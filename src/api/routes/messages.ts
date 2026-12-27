import { Hono } from "hono";
import { eq, and, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { user as userTable, message, conversation, block, notification } from "../../db/schema";
import { sendMessageSchema } from "../../lib/validation";
import { getDmThread, getInbox } from "../../lib/dm";
import { rateLimit } from "../../lib/ratelimit";
import { genId } from "../../lib/utils";
import { encryptText } from "../../lib/crypto";
import { notify } from "../../lib/notify";
import { mediaUrl } from "../../lib/upload";

// /api/messages
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

// 会話ペアの正規化（user1 < user2）
function pair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

async function findUser(db: AppEnv["Variables"]["db"], username: string) {
  const rows = await db
    .select({ id: userTable.id, username: userTable.username, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(eq(userTable.username, username))
    .limit(1);
  return rows[0] ?? null;
}

async function eitherBlocked(db: AppEnv["Variables"]["db"], a: string, b: string) {
  const rows = await db
    .select({ id: block.id })
    .from(block)
    .where(
      sql`(${block.blockerId} = ${a} AND ${block.blockedId} = ${b}) OR (${block.blockerId} = ${b} AND ${block.blockedId} = ${a})`,
    )
    .limit(1);
  return rows.length > 0;
}

// 未読メッセージ総数（ヘッダーのバッジ用）
app.get("/unread-count", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rows = await db
    .select({ n: sql<number>`count(*)` })
    .from(message)
    .where(and(eq(message.recipientId, me.id), eq(message.isRead, false)));
  return c.json({ count: Number(rows[0]?.n ?? 0) });
});

// 受信箱（会話一覧）
app.get("/", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  const conversations = await getInbox(db, me.id, encKey);
  return c.json({ conversations });
});

// 特定ユーザーとのスレッド取得。?after=<ISO日時> で差分のみ取得（ポーリング用）。
app.get("/:username", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const afterParam = c.req.query("after");
  const after = afterParam ? new Date(afterParam) : null;
  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  const mediaBase = (c.env as any).PUBLIC_R2_PUBLIC_URL as string | undefined;

  const thread = await getDmThread(db, me.id, c.req.param("username"), encKey, { after, mediaBase });
  if (!thread) return c.json({ error: "ユーザーが見つかりません" }, 404);
  return c.json(thread);
});

// 会話の自分宛メッセージを既読化（副作用のある操作は POST に分離）
app.post("/:username/read", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const other = await findUser(db, c.req.param("username"));
  if (!other) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const [u1, u2] = pair(me.id, other.id);
  const convRows = await db
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.user1Id, u1), eq(conversation.user2Id, u2)))
    .limit(1);
  const convId = convRows[0]?.id ?? null;
  if (convId) {
    await db
      .update(message)
      .set({ isRead: true })
      .where(and(eq(message.conversationId, convId), eq(message.recipientId, me.id), eq(message.isRead, false)));
  }
  // 実際に会話を開いて読んだので、相手からの message 通知も通知ベル側で既読化し整合させる
  // （ベルを開いただけでは DM を読んだことにならない＝ここでのみ既読にする）
  await db
    .update(notification)
    .set({ isRead: true })
    .where(
      and(
        eq(notification.userId, me.id),
        eq(notification.type, "message"),
        eq(notification.actorId, other.id),
        eq(notification.isRead, false),
      ),
    );
  return c.json({ ok: true });
});

// メッセージ送信
app.post("/:username", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const other = await findUser(db, c.req.param("username"));
  if (!other) return c.json({ error: "ユーザーが見つかりません" }, 404);
  if (other.id === me.id) return c.json({ error: "自分には送信できません" }, 400);

  if (await eitherBlocked(db, me.id, other.id)) {
    return c.json({ error: "このユーザーにはメッセージを送れません" }, 403);
  }

  const parsed = sendMessageSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const body = (parsed.data.body ?? "").trim();
  const imageKey = parsed.data.imageKey ?? null;
  if (!body && !imageKey) return c.json({ error: "空のメッセージは送れません" }, 400);

  // レート制限: 60秒あたり30通（KV の expirationTtl は最低60秒）
  const rl = await rateLimit(c.env.KV, `dm:${me.id}`, 30, 60);
  if (!rl.ok) return c.json({ error: "送信が多すぎます。少し待ってください" }, 429);

  // DM本文の保存時暗号化（鍵未設定なら平文のまま＝無効）。本文とプレビューを暗号化。
  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  const mediaBase = (c.env as any).PUBLIC_R2_PUBLIC_URL as string | undefined;
  const encBody = await encryptText(encKey, body);

  // 会話を取得 or 作成
  const [u1, u2] = pair(me.id, other.id);
  const now = new Date();
  // 画像のみの場合は一覧プレビューに「📷 画像」を出す
  const previewText = body ? body.slice(0, 120) : "📷 画像";
  const preview = await encryptText(encKey, previewText);
  const existing = await db
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.user1Id, u1), eq(conversation.user2Id, u2)))
    .limit(1);

  let convId: string;
  if (existing.length) {
    convId = existing[0].id;
    await db
      .update(conversation)
      .set({ lastMessageAt: now, lastMessageText: preview, lastSenderId: me.id })
      .where(eq(conversation.id, convId));
  } else {
    convId = genId("conv");
    await db
      .insert(conversation)
      .values({
        id: convId,
        user1Id: u1,
        user2Id: u2,
        lastMessageAt: now,
        lastMessageText: preview,
        lastSenderId: me.id,
      })
      .onConflictDoNothing();
    // 競合で挿入されなかった場合は既存会話のIDを使う（message の FK を壊さない）
    const got = await db
      .select({ id: conversation.id })
      .from(conversation)
      .where(and(eq(conversation.user1Id, u1), eq(conversation.user2Id, u2)))
      .limit(1);
    convId = got[0]?.id ?? convId;
  }

  const msgId = genId("msg");
  await db.insert(message).values({
    id: msgId,
    conversationId: convId,
    senderId: me.id,
    recipientId: other.id,
    body: encBody,
    imageKey,
    isRead: false,
    createdAt: now,
  });

  // DM の通知（受信箱に行＋Push）はレスポンスをブロックしない。
  // 通知生成には複数の DB クエリが要るが、送信者の体感速度には無関係なので
  // executionCtx.waitUntil でバックグラウンド実行し、応答はメッセージ挿入直後に返す。
  const notifyTask = notify(c, {
    recipientId: other.id,
    actorId: me.id,
    type: "message",
    prefKey: "notifyMessages",
    targetType: "message",
    // DM本文を通知行に平文で残さない（保存時暗号化の一貫性）。Pushは配信のみで非保存。
    excerpt: null,
    push: {
      title: `@${me.username} さんからメッセージ`,
      body: body ? body.slice(0, 140) : "画像を送信しました",
      url: `/messages/${me.username}`,
      tag: `dm-${me.id}`,
    },
  }).catch(() => {});
  if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(notifyTask);
  else await notifyTask;

  return c.json({
    ok: true,
    message: {
      id: msgId,
      body,
      imageUrl: mediaUrl(imageKey, mediaBase),
      fromMe: true,
      senderId: me.id,
      isRead: false,
      createdAt: now,
    },
  });
});

export default app;
