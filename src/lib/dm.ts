// DM スレッド取得の共有ロジック。API (/api/messages/:username) と
// メッセージページの SSR で共用し、初回表示をサーバー側で用意できるようにする。
import { and, eq, or, asc, desc, gte, sql, inArray } from "drizzle-orm";
import type { DB } from "../db";
import { user as userTable, message, conversation, block } from "../db/schema";
import { decryptText } from "./crypto";
import { mediaUrl } from "./upload";

export interface InboxItem {
  username: string;
  name: string | null;
  image: string | null;
  lastMessageText: string;
  lastMessageAt: Date;
  lastFromMe: boolean;
  unread: number;
}

// 受信箱（会話一覧）を取得。API /api/messages と /messages ページの SSR で共用。
export async function getInbox(db: DB, meId: string, encKey: string | undefined): Promise<InboxItem[]> {
  const convs = await db
    .select()
    .from(conversation)
    .where(or(eq(conversation.user1Id, meId), eq(conversation.user2Id, meId)))
    .orderBy(desc(conversation.lastMessageAt))
    .limit(50);
  if (!convs.length) return [];

  const otherIds = [...new Set(convs.map((conv) => (conv.user1Id === meId ? conv.user2Id : conv.user1Id)))];
  const convIds = convs.map((conv) => conv.id);

  // 相手ユーザー・ブロック関係・未読件数を各1クエリで一括取得（N+1回避）。
  const [users, blocks, unreadRows] = await Promise.all([
    db
      .select({ id: userTable.id, username: userTable.username, name: userTable.name, image: userTable.image })
      .from(userTable)
      .where(inArray(userTable.id, otherIds)),
    db
      .select({ blocker: block.blockerId, blocked: block.blockedId })
      .from(block)
      .where(or(eq(block.blockerId, meId), eq(block.blockedId, meId))),
    db
      .select({ conversationId: message.conversationId, n: sql<number>`count(*)` })
      .from(message)
      .where(and(eq(message.recipientId, meId), eq(message.isRead, false), inArray(message.conversationId, convIds)))
      .groupBy(message.conversationId),
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const blockedSet = new Set(blocks.map((b) => (b.blocker === meId ? b.blocked : b.blocker)));
  const unreadMap = new Map(unreadRows.map((r) => [r.conversationId, Number(r.n)]));

  const visible = convs.filter((conv) => {
    const otherId = conv.user1Id === meId ? conv.user2Id : conv.user1Id;
    return !blockedSet.has(otherId) && userMap.has(otherId);
  });
  return Promise.all(
    visible.map(async (conv) => {
      const otherId = conv.user1Id === meId ? conv.user2Id : conv.user1Id;
      const other = userMap.get(otherId)!;
      return {
        username: other.username,
        name: other.name,
        image: other.image,
        lastMessageText: await decryptText(encKey, conv.lastMessageText),
        lastMessageAt: conv.lastMessageAt,
        lastFromMe: conv.lastSenderId === meId,
        unread: unreadMap.get(conv.id) ?? 0,
      };
    }),
  );
}

// 会話ペアの正規化（user1 < user2）
function pair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export interface DmThread {
  peer: { username: string; name: string | null; image: string | null };
  blocked: boolean;
  messages: Array<{ id: string; body: string; imageUrl: string | null; fromMe: boolean; createdAt: Date; isRead: boolean }>;
  peerReadAt: Date | null;
}

// 相手ユーザー名でスレッドを取得。見つからない/自分自身なら null。
// opts.after を渡すと差分（その時刻以降）のみ取得する（ポーリング用）。
export async function getDmThread(
  db: DB,
  meId: string,
  otherUsername: string,
  encKey: string | undefined,
  opts: { after?: Date | null; mediaBase?: string | null } = {},
): Promise<DmThread | null> {
  const otherRows = await db
    .select({ id: userTable.id, username: userTable.username, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(eq(userTable.username, otherUsername))
    .limit(1);
  const other = otherRows[0];
  if (!other || other.id === meId) return null;

  const [u1, u2] = pair(meId, other.id);
  const [blockRows, convRows] = await Promise.all([
    db
      .select({ id: block.id })
      .from(block)
      .where(
        sql`(${block.blockerId} = ${meId} AND ${block.blockedId} = ${other.id}) OR (${block.blockerId} = ${other.id} AND ${block.blockedId} = ${meId})`,
      )
      .limit(1),
    db
      .select({ id: conversation.id })
      .from(conversation)
      .where(and(eq(conversation.user1Id, u1), eq(conversation.user2Id, u2)))
      .limit(1),
  ]);
  const blocked = blockRows.length > 0;
  const convId = convRows[0]?.id ?? null;

  const validAfter = opts.after && !isNaN(opts.after.getTime()) ? opts.after : null;

  let rows: { id: string; body: string; imageKey: string | null; senderId: string; isRead: boolean; createdAt: Date }[] = [];
  let peerReadAt: Date | null = null;
  if (convId) {
    const [msgRows, readRows] = await Promise.all([
      db
        .select({
          id: message.id,
          body: message.body,
          imageKey: message.imageKey,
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
        .limit(200),
      db
        .select({ at: message.createdAt })
        .from(message)
        .where(and(eq(message.conversationId, convId), eq(message.senderId, meId), eq(message.isRead, true)))
        .orderBy(desc(message.createdAt))
        .limit(1),
    ]);
    rows = msgRows as any;
    peerReadAt = readRows[0]?.at ?? null;
  }

  const messages = await Promise.all(
    rows.map(async (m) => ({
      id: m.id,
      body: await decryptText(encKey, m.body),
      imageUrl: mediaUrl(m.imageKey, opts.mediaBase),
      fromMe: m.senderId === meId,
      isRead: m.isRead,
      createdAt: m.createdAt,
    })),
  );

  return {
    peer: { username: other.username, name: other.name, image: other.image },
    blocked,
    messages,
    peerReadAt,
  };
}
