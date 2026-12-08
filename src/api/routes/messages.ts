import { Hono } from "hono";
import { eq, and, or, desc, asc, gte, sql, inArray } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { user as userTable, message, conversation, block } from "../../db/schema";
import { sendMessageSchema } from "../../lib/validation";
import { rateLimit } from "../../lib/ratelimit";
import { genId } from "../../lib/utils";
import { encryptText, decryptText } from "../../lib/crypto";
import { notify } from "../../lib/notify";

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
  if (!convs.length) return c.json({ conversations: [] });

  const otherIds = [...new Set(convs.map((conv) => (conv.user1Id === me.id ? conv.user2Id : conv.user1Id)))];
  const convIds = convs.map((conv) => conv.id);

  // 相手ユーザー・ブロック関係・未読件数を各1クエリで一括取得（N+1回避）
  const [users, blocks, unreadRows] = await Promise.all([
    db
      .select({ id: userTable.id, username: userTable.username, name: userTable.name, image: userTable.image })
      .from(userTable)
      .where(inArray(userTable.id, otherIds)),
    db
      .select({ blocker: block.blockerId, blocked: block.blockedId })
      .from(block)
      .where(or(eq(block.blockerId, me.id), eq(block.blockedId, me.id))),
    db
      .select({ conversationId: message.conversationId, n: sql<number>`count(*)` })
      .from(message)
      .where(and(eq(message.recipientId, me.id), eq(message.isRead, false), inArray(message.conversationId, convIds)))
      .groupBy(message.conversationId),
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const blockedSet = new Set(blocks.map((b) => (b.blocker === me.id ? b.blocked : b.blocker)));
  const unreadMap = new Map(unreadRows.map((r) => [r.conversationId, Number(r.n)]));

  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  // 表示対象（ブロック相手・不明ユーザーを除外）だけに絞り、プレビュー復号は並列化（直列awaitを回避）
  const visible = convs.filter((conv) => {
    const otherId = conv.user1Id === me.id ? conv.user2Id : conv.user1Id;
    return !blockedSet.has(otherId) && userMap.has(otherId);
  });
  const items = await Promise.all(
    visible.map(async (conv) => {
      const otherId = conv.user1Id === me.id ? conv.user2Id : conv.user1Id;
      const other = userMap.get(otherId)!;
      return {
        username: other.username,
        name: other.name,
        image: other.image,
        lastMessageText: await decryptText(encKey, conv.lastMessageText),
        lastMessageAt: conv.lastMessageAt,
        lastFromMe: conv.lastSenderId === me.id,
        unread: unreadMap.get(conv.id) ?? 0,
      };
    }),
  );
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

  // ポーリング時は ?after=<ISO日時> で差分のみ取得（毎回全件を再取得・再復号しない）。
  // 境界の取りこぼし回避のため gte にし、重複はクライアントの seen セットで除外する。
  const afterParam = c.req.query("after");
  const after = afterParam ? new Date(afterParam) : null;
  const validAfter = after && !isNaN(after.getTime()) ? after : null;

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
      .where(
        validAfter
          ? and(eq(message.conversationId, convId), gte(message.createdAt, validAfter))
          : eq(message.conversationId, convId),
      )
      .orderBy(asc(message.createdAt))
      .limit(200);
  }

  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  const decrypted = await Promise.all(
    msgs.map(async (m) => ({ ...m, body: await decryptText(encKey, m.body), fromMe: m.senderId === me.id })),
  );
  return c.json({
    peer: { username: other.username, name: other.name, image: other.image },
    blocked,
    messages: decrypted,
  });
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
  const body = parsed.data.body.trim();
  if (!body) return c.json({ error: "空のメッセージは送れません" }, 400);

  // レート制限: 60秒あたり30通（KV の expirationTtl は最低60秒）
  const rl = await rateLimit(c.env.KV, `dm:${me.id}`, 30, 60);
  if (!rl.ok) return c.json({ error: "送信が多すぎます。少し待ってください" }, 429);

  // DM本文の保存時暗号化（鍵未設定なら平文のまま＝無効）。本文とプレビューを暗号化。
  const encKey = (c.env as any).DM_ENCRYPTION_KEY as string | undefined;
  const encBody = await encryptText(encKey, body);

  // 会話を取得 or 作成
  const [u1, u2] = pair(me.id, other.id);
  const now = new Date();
  const preview = await encryptText(encKey, body.slice(0, 120));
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
    isRead: false,
    createdAt: now,
  });

  // DM の通知（受信箱に行＋Push）。遷移先はメッセージ画面。
  await notify(c, {
    recipientId: other.id,
    actorId: me.id,
    type: "message",
    prefKey: "notifyMessages",
    targetType: "message",
    // DM本文を通知行に平文で残さない（保存時暗号化の一貫性）。Pushは配信のみで非保存。
    excerpt: null,
    push: {
      title: `@${me.username} さんからメッセージ`,
      body: body.slice(0, 140),
      url: `/messages/${me.username}`,
      tag: `dm-${me.id}`,
    },
  });

  return c.json({
    ok: true,
    message: { id: msgId, body, fromMe: true, senderId: me.id, isRead: false, createdAt: now },
  });
});

export default app;
