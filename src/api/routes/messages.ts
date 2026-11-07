import { Hono } from "hono";
import { eq, and, or, desc, asc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { user as userTable, message, conversation, block } from "../../db/schema";
import { sendMessageSchema } from "../../lib/validation";
import { rateLimit } from "../../lib/ratelimit";
import { genId } from "../../lib/utils";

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

  const convs = await db
    .select()
    .from(conversation)
    .where(or(eq(conversation.user1Id, me.id), eq(conversation.user2Id, me.id)))
    .orderBy(desc(conversation.lastMessageAt))
    .limit(50);

  const items = [];
  for (const conv of convs) {
    const otherId = conv.user1Id === me.id ? conv.user2Id : conv.user1Id;
    // ブロック関係のある相手は受信箱から除外
    if (await eitherBlocked(db, me.id, otherId)) continue;
    const other = await db
      .select({ username: userTable.username, name: userTable.name, image: userTable.image })
      .from(userTable)
      .where(eq(userTable.id, otherId))
      .limit(1);
    if (!other.length) continue;
    const unread = await db
      .select({ n: sql<number>`count(*)` })
      .from(message)
      .where(
        and(
          eq(message.conversationId, conv.id),
          eq(message.recipientId, me.id),
          eq(message.isRead, false),
        ),
      );
    items.push({
      username: other[0].username,
      name: other[0].name,
      image: other[0].image,
      lastMessageText: conv.lastMessageText,
      lastMessageAt: conv.lastMessageAt,
      lastFromMe: conv.lastSenderId === me.id,
      unread: Number(unread[0]?.n ?? 0),
    });
  }
  return c.json({ conversations: items });
});

// 特定ユーザーとのスレッド取得（取得時に相手→自分のメッセージを既読化）
app.get("/:username", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const other = await findUser(db, c.req.param("username"));
  if (!other) return c.json({ error: "ユーザーが見つかりません" }, 404);
  if (other.id === me.id) return c.json({ error: "自分とは会話できません" }, 400);

  const blocked = await eitherBlocked(db, me.id, other.id);
  const [u1, u2] = pair(me.id, other.id);
  const convRows = await db
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.user1Id, u1), eq(conversation.user2Id, u2)))
    .limit(1);
  const convId = convRows[0]?.id ?? null;

  let msgs: any[] = [];
  if (convId) {
    msgs = await db
      .select({
        id: message.id,
        body: message.body,
        senderId: message.senderId,
        isRead: message.isRead,
        createdAt: message.createdAt,
      })
      .from(message)
      .where(eq(message.conversationId, convId))
      .orderBy(asc(message.createdAt))
      .limit(200);

    // 自分宛の未読を既読化
    await db
      .update(message)
      .set({ isRead: true })
      .where(
        and(
          eq(message.conversationId, convId),
          eq(message.recipientId, me.id),
          eq(message.isRead, false),
        ),
      );
  }

  return c.json({
    peer: { username: other.username, name: other.name, image: other.image },
    blocked,
    messages: msgs.map((m) => ({ ...m, fromMe: m.senderId === me.id })),
  });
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
  const body = parsed.data.body.trim();
  if (!body) return c.json({ error: "空のメッセージは送れません" }, 400);

  // レート制限: 60秒あたり30通（KV の expirationTtl は最低60秒）
  const rl = await rateLimit(c.env.KV, `dm:${me.id}`, 30, 60);
  if (!rl.ok) return c.json({ error: "送信が多すぎます。少し待ってください" }, 429);

  // 会話を取得 or 作成
  const [u1, u2] = pair(me.id, other.id);
  const now = new Date();
  const preview = body.slice(0, 120);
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
    await db.insert(conversation).values({
      id: convId,
      user1Id: u1,
      user2Id: u2,
      lastMessageAt: now,
      lastMessageText: preview,
      lastSenderId: me.id,
    });
  }

  const msgId = genId("msg");
  await db.insert(message).values({
    id: msgId,
    conversationId: convId,
    senderId: me.id,
    recipientId: other.id,
    body,
    isRead: false,
    createdAt: now,
  });

  return c.json({
    ok: true,
    message: { id: msgId, body, fromMe: true, senderId: me.id, isRead: false, createdAt: now },
  });
});

export default app;
