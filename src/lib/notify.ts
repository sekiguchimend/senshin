// =====================================================================
// 通知ヘルパー: アプリ内通知行の作成 + Web Push 送信を一手に。
// - 自分自身へは通知しない
// - ブロック関係（双方向いずれか）があれば通知しない
// - 受信者の通知プリファレンスが off なら通知しない
// - Push 送信はレスポンスをブロックしない（executionCtx.waitUntil）
// =====================================================================
import type { Context } from "hono";
import { eq, and, or, inArray } from "drizzle-orm";
import type { AppEnv } from "../api/types";
import type { DB } from "../db";
import {
  notification,
  pushSubscription,
  block,
  user as userTable,
} from "../db/schema";
import { genId } from "./utils";
import { sendPush, isPushConfigured, type PushPayload } from "./webpush";

type NotifyType = "comment_reply" | "post_reply" | "mention" | "follow" | "mod" | "system" | "message";
type PrefKey = "notifyReplies" | "notifyFollows" | "notifyMentions" | "notifyMessages";

export interface NotifyInput {
  recipientId: string;
  actorId?: string | null;
  type?: NotifyType | null; // null なら受信箱に行を作らず Push のみ（DM等）
  prefKey?: PrefKey | null; // この設定が off なら通知しない
  targetType?: "post" | "comment" | "message" | null;
  targetId?: string | null;
  postId?: string | null;
  excerpt?: string | null;
  push: PushPayload;
}

async function sendToUserSubscriptions(
  db: DB,
  env: CloudflareEnv,
  userId: string,
  payload: PushPayload,
): Promise<void> {
  const subs = await db
    .select()
    .from(pushSubscription)
    .where(eq(pushSubscription.userId, userId));
  for (const s of subs) {
    try {
      const res = await sendPush(env, { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload);
      if (res.gone) {
        await db.delete(pushSubscription).where(eq(pushSubscription.id, s.id));
      }
    } catch {
      // 1端末の失敗は無視して継続
    }
  }
}

export async function notify(c: Context<AppEnv>, input: NotifyInput): Promise<void> {
  const db = c.get("db");
  const { recipientId, actorId = null } = input;
  if (!recipientId || recipientId === actorId) return;

  // ブロック関係（双方向）があれば通知しない
  if (actorId) {
    const blocked = await db
      .select({ id: block.id })
      .from(block)
      .where(
        or(
          and(eq(block.blockerId, recipientId), eq(block.blockedId, actorId)),
          and(eq(block.blockerId, actorId), eq(block.blockedId, recipientId)),
        ),
      )
      .limit(1);
    if (blocked.length) return;
  }

  // プリファレンス判定
  if (input.prefKey) {
    const rows = await db
      .select({
        notifyReplies: userTable.notifyReplies,
        notifyFollows: userTable.notifyFollows,
        notifyMentions: userTable.notifyMentions,
        notifyMessages: userTable.notifyMessages,
      })
      .from(userTable)
      .where(eq(userTable.id, recipientId))
      .limit(1);
    const allowed = rows[0] ? rows[0][input.prefKey] : true;
    if (!allowed) return;
  }

  // 受信箱の行を作成
  if (input.type) {
    await db.insert(notification).values({
      id: genId("ntf"),
      userId: recipientId,
      type: input.type,
      actorId,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      postId: input.postId ?? null,
      excerpt: input.excerpt ?? null,
    });
  }

  // Web Push（非ブロッキング）
  if (isPushConfigured(c.env)) {
    const task = sendToUserSubscriptions(db, c.env, recipientId, input.push);
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(task);
    else await task.catch(() => {});
  }
}

// 1投稿/コメントあたりに通知するメンションの最大数（メンション爆撃対策）
const MAX_MENTIONS = 10;

// 本文から @username を抽出（重複排除・上限付き）
export function extractMentions(body: string): string[] {
  const set = new Set<string>();
  const re = /@([a-zA-Z0-9_]{3,20})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    set.add(m[1]);
    if (set.size >= MAX_MENTIONS) break;
  }
  return [...set];
}

// 本文中のメンション宛てに通知する。actor 自身は除外。
export async function notifyMentions(
  c: Context<AppEnv>,
  opts: {
    body: string;
    actorId: string;
    actorName: string;
    postId: string;
    targetType: "post" | "comment";
    targetId: string;
    excerpt: string;
    url: string;
    excludeUserIds?: string[]; // 既に別通知を送った相手（二重通知防止）
  },
): Promise<void> {
  const names = extractMentions(opts.body);
  if (!names.length) return;
  const db = c.get("db");
  const users = await db
    .select({ id: userTable.id, username: userTable.username })
    .from(userTable)
    .where(inArray(userTable.username, names));
  const exclude = new Set([opts.actorId, ...(opts.excludeUserIds ?? [])]);
  for (const u of users) {
    if (exclude.has(u.id)) continue;
    await notify(c, {
      recipientId: u.id,
      actorId: opts.actorId,
      type: "mention",
      prefKey: "notifyMentions",
      targetType: opts.targetType,
      targetId: opts.targetId,
      postId: opts.postId,
      excerpt: opts.excerpt,
      push: {
        title: `@${opts.actorName} さんがあなたにメンションしました`,
        body: opts.excerpt,
        url: opts.url,
        tag: `mention-${opts.targetId}`,
      },
    });
  }
}
