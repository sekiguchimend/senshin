// フィードアルゴリズム v1 の中核。
// 「反応率（反応数÷表示数）をベイズ平滑化」＋「鮮度減衰」＋「探索ボーナス(UCB風)」＋
// 「個人化（興味の親和性＋フォロー）」で各ユーザー×各投稿のスコアを出す。
// すべてサーバー完結（D1 のみ、cron 不要）。シグナル記録は best-effort で本流を壊さない。

import { sql, inArray, eq } from "drizzle-orm";
import type { DB } from "../db";
import { post, userAffinity, follow } from "../db/schema";

// ── チューニング定数（将来 KV で可変にできる） ──────────────────
// 反応の重み（E: 加重ポジ反応）。score は up-down の純量なのでそのまま使う。
const W_SCORE = 1.0;
const W_COMMENT = 2.0;
const W_OPEN = 0.5;
// ベイズ平滑化: 最初の C 表示は全体平均 MU に引き寄せる（少数標本の暴れを抑える）
const C_PRIOR = 60;
const MU_PRIOR = 0.15; // プラットフォーム平均反応率の事前値
// 鮮度の時定数（時間）。古い良投稿が居座り続けないように。
const TAU_HOURS = 36;
// 探索（まだ見せ足りない有望株を“後押し”。表示が増えるほど減衰＝seed→expand）。
// 強すぎると毎回フィードが総入れ替えになるので、鮮度・品質・個人化を主役にする控えめな値。
const BETA_EXP = 0.2;
// 個人化の重み
const BETA_AFF = 1.2; // 興味の親和性（グループ）
const BETA_FOLLOW = 0.8; // フォロー著者ブースト
// 親和性の時間減衰（cron 不可のため読み取り時に lazy 適用）。
// 最後の反応から TAU_AFF_DAYS 経つと興味の重みが 1/e に減る＝古い興味は薄れる。
const TAU_AFF_DAYS = 30;

// 反応シグナルごとの親和性加算（興味の鮮度）
export const AFFINITY_DELTA = {
  open: 0.5,
  upvote: 1.0,
  comment: 2.0,
  save: 3.0,
  downvote: -1.0,
} as const;
export type EngagementKind = keyof typeof AFFINITY_DELTA;

// スコア計算に必要な最小限のフィールド
export interface ScorablePost {
  score: number;
  commentCount: number;
  impressions?: number;
  opens?: number;
  createdAt: Date;
  communityId?: string;
  authorId?: string;
}

// 閲覧者の個人化コンテキスト（未ログイン時は null）
export interface ViewerContext {
  affinity: Map<string, number>; // communityId -> 0..1 に正規化した親和性
  followed: Set<string>; // フォロー中の著者 id
}

// 投票などから渡る「今」。テスト容易性のため引数化。
export function feedScore(p: ScorablePost, ctx: ViewerContext | null, now: number): number {
  const impr = Math.max(p.impressions ?? 0, p.opens ?? 0);
  const E = p.score * W_SCORE + p.commentCount * W_COMMENT + (p.opens ?? 0) * W_OPEN;
  // ベイズ平滑化した反応率
  const er = (E + C_PRIOR * MU_PRIOR) / (impr + C_PRIOR);
  const ageHours = Math.max(0.1, (now - p.createdAt.getTime()) / 3_600_000);
  const freshness = Math.exp(-ageHours / TAU_HOURS);
  const quality = er * freshness;
  // 探索ボーナス: 表示が少ないほど大きく、増えるほど減衰
  const explore = BETA_EXP / Math.sqrt(impr + 2);
  let personal = 0;
  if (ctx && p.communityId) {
    const aff = ctx.affinity.get(p.communityId) ?? 0;
    personal = BETA_AFF * aff;
  }
  if (ctx && p.authorId && ctx.followed.has(p.authorId)) {
    personal += BETA_FOLLOW;
  }
  return quality + explore + personal;
}

// 閲覧者の個人化コンテキストを1リクエストにつき1回ロードする。
export async function loadViewerContext(db: DB, viewerId: string | null): Promise<ViewerContext | null> {
  if (!viewerId) return null;
  const [affRows, followRows] = await Promise.all([
    db
      .select({ communityId: userAffinity.communityId, weight: userAffinity.weight, updatedAt: userAffinity.updatedAt })
      .from(userAffinity)
      .where(eq(userAffinity.userId, viewerId)),
    db.select({ followingId: follow.followingId }).from(follow).where(eq(follow.followerId, viewerId)),
  ]);
  // 時間減衰（lazy）: 最後の反応からの経過で興味を薄める。そのうえで最大重みで正規化（0..1）。
  const now = Date.now();
  const decayed: { communityId: string; w: number }[] = [];
  let maxW = 0;
  for (const r of affRows) {
    const ageDays = Math.max(0, (now - r.updatedAt.getTime()) / 86_400_000);
    const w = Math.max(0, r.weight) * Math.exp(-ageDays / TAU_AFF_DAYS);
    decayed.push({ communityId: r.communityId, w });
    if (w > maxW) maxW = w;
  }
  const affinity = new Map<string, number>();
  if (maxW > 0) {
    for (const d of decayed) affinity.set(d.communityId, d.w / maxW);
  }
  const followed = new Set<string>(followRows.map((r) => r.followingId));
  return { affinity, followed };
}

// ── シグナル記録（best-effort） ──────────────────────────────

// 興味の親和性を加算（upsert）。communityId 必須。
export async function recordAffinity(
  db: DB,
  userId: string,
  communityId: string,
  kind: EngagementKind,
): Promise<void> {
  const delta = AFFINITY_DELTA[kind];
  if (!delta) return;
  try {
    await db
      .insert(userAffinity)
      .values({ userId, communityId, weight: delta })
      .onConflictDoUpdate({
        target: [userAffinity.userId, userAffinity.communityId],
        set: { weight: sql`max(0, ${userAffinity.weight} + ${delta})`, updatedAt: new Date() },
      });
  } catch {
    // 親和性の記録失敗は本流に影響させない
  }
}

// 投稿の開封数を +1（詳細閲覧時）
export async function bumpOpen(db: DB, postId: string): Promise<void> {
  try {
    await db.update(post).set({ opens: sql`${post.opens} + 1` }).where(eq(post.id, postId));
  } catch {}
}

// フィードに載った投稿の表示数を +1（配信時）
export async function bumpImpressions(db: DB, postIds: string[]): Promise<void> {
  if (!postIds.length) return;
  try {
    await db
      .update(post)
      .set({ impressions: sql`${post.impressions} + 1` })
      .where(inArray(post.id, postIds));
  } catch {}
}
