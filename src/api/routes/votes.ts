import { Hono } from "hono";
import { eq, and, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { vote, post, comment, community, user as userTable } from "../../db/schema";
import { voteSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import { recordAffinity } from "../../lib/feed-signals";
import { notify } from "../../lib/notify";

// /api/vote
const app = new Hono<AppEnv>();

app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;

  const rl = await rateLimit(c.env.KV, `vote:${u.id}`, 60, 60);
  if (!rl.ok) return c.json({ error: "操作が多すぎます。少し待ってください" }, 429);

  const body = await c.req.json().catch(() => ({}));
  const parsed = voteSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const { targetType, targetId, value } = parsed.data;

  // ターゲット存在チェック（削除済みには投票不可。作者IDはカルマ集計に使う）
  const targetTable = targetType === "post" ? post : comment;
  const exists = await db
    .select({ id: targetTable.id, authorId: targetTable.authorId })
    .from(targetTable)
    .where(and(eq(targetTable.id, targetId), eq(targetTable.isDeleted, false)))
    .limit(1);
  if (!exists.length) return c.json({ error: "対象が見つかりません" }, 404);
  const authorId = exists[0].authorId;

  // 既存の投票を取得（ユニーク制約により最大1件）
  const existing = await db
    .select()
    .from(vote)
    .where(
      and(
        eq(vote.userId, u.id),
        eq(vote.targetType, targetType),
        eq(vote.targetId, targetId),
      ),
    )
    .limit(1);

  const prev = existing[0]?.value ?? 0;
  let next = value;
  // 同じ値を再度押したら取り消し（トグル）
  if (prev === value && value !== 0) next = 0;

  const delta = next - prev; // スコアの増減
  if (delta === 0 && prev === next) {
    // 変化なし
    return c.json({ ok: true, value: prev, delta: 0 });
  }

  if (next === 0) {
    // 取り消し
    if (existing.length) {
      await db
        .delete(vote)
        .where(
          and(
            eq(vote.userId, u.id),
            eq(vote.targetType, targetType),
            eq(vote.targetId, targetId),
          ),
        );
    }
  } else if (existing.length) {
    // 切り替え（up <-> down）
    await db.update(vote).set({ value: next }).where(eq(vote.id, existing[0].id));
  } else {
    // 新規投票（二重投票はユニーク制約で防止。競合時は 500 でなく no-op）
    await db
      .insert(vote)
      .values({
        id: genId("vote"),
        userId: u.id,
        targetType,
        targetId,
        value: next,
      })
      .onConflictDoNothing();
  }

  // スコアを再集計（denormalized score を delta で更新）
  if (delta !== 0) {
    if (targetType === "post") {
      await db
        .update(post)
        .set({ score: sql`${post.score} + ${delta}` })
        .where(eq(post.id, targetId));
    } else {
      await db
        .update(comment)
        .set({ score: sql`${comment.score} + ${delta}` })
        .where(eq(comment.id, targetId));
    }
    // 作者のカルマも同じ delta で増減（自己投票は算入しない）
    if (authorId && authorId !== u.id) {
      await db
        .update(userTable)
        .set(
          targetType === "post"
            ? { postKarma: sql`${userTable.postKarma} + ${delta}` }
            : { commentKarma: sql`${userTable.commentKarma} + ${delta}` },
        )
        .where(eq(userTable.id, authorId));
    }
  }

  // 興味の親和性を更新（投稿への投票のみ。up=関心+, down=関心-）。best-effort。
  if (targetType === "post" && next !== 0) {
    const prow = await db
      .select({ cid: post.communityId })
      .from(post)
      .where(eq(post.id, targetId))
      .limit(1);
    if (prow[0]?.cid) await recordAffinity(db, u.id, prow[0].cid, next > 0 ? "upvote" : "downvote");
  }

  // いいね通知（新規アップ投票のみ）。自己投票・作者不在は除外。
  // 取り消し→再いいねの連打で通知が増えないよう、同一相手・同一対象の既存like通知があれば送らない。
  if (next === 1 && prev <= 0 && authorId && authorId !== u.id) {
    const task = notifyLike(c, { actorId: u.id, actorName: u.username, authorId, targetType, targetId });
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(task);
    else await task.catch(() => {});
  }

  // 最新スコアを返す
  const fresh = await db
    .select({ score: targetTable.score })
    .from(targetTable)
    .where(eq(targetTable.id, targetId))
    .limit(1);

  return c.json({ ok: true, value: next, delta, score: fresh[0]?.score ?? 0 });
});

// 「いいね」通知を1件組み立てて送る。遷移先URL・抜粋はここで解決する。
async function notifyLike(
  c: Parameters<typeof notify>[0],
  opts: {
    actorId: string;
    actorName: string;
    authorId: string;
    targetType: "post" | "comment";
    targetId: string;
  },
): Promise<void> {
  const db = c.get("db");

  // 遷移先（/g/:slug/:postId[#comment-:id]）と抜粋を解決
  let postId: string | null = null;
  let slug: string | null = null;
  let excerpt = "";
  if (opts.targetType === "post") {
    const rows = await db
      .select({ title: post.title, slug: community.slug })
      .from(post)
      .innerJoin(community, eq(post.communityId, community.id))
      .where(eq(post.id, opts.targetId))
      .limit(1);
    if (!rows.length) return;
    postId = opts.targetId;
    slug = rows[0].slug;
    excerpt = rows[0].title ?? "";
  } else {
    const rows = await db
      .select({ body: comment.body, postId: comment.postId, slug: community.slug })
      .from(comment)
      .innerJoin(post, eq(comment.postId, post.id))
      .innerJoin(community, eq(post.communityId, community.id))
      .where(eq(comment.id, opts.targetId))
      .limit(1);
    if (!rows.length) return;
    postId = rows[0].postId;
    slug = rows[0].slug;
    excerpt = (rows[0].body ?? "").slice(0, 140);
  }
  if (!postId || !slug) return;

  const base = `/g/${slug}/${postId}`;
  const url = opts.targetType === "comment" ? `${base}#comment-${opts.targetId}` : base;

  await notify(c, {
    recipientId: opts.authorId,
    actorId: opts.actorId,
    type: "like",
    prefKey: "notifyLikes",
    targetType: opts.targetType,
    targetId: opts.targetId,
    postId,
    excerpt,
    aggregate: true, // 1投稿1行に畳む（「〇〇さん他N人がいいね」）
    push: {
      title: `@${opts.actorName} さんがいいねしました`,
      body: excerpt,
      url,
      tag: `like-${opts.targetId}`,
    },
  });
}

export default app;
