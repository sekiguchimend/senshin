import { Hono } from "hono";
import { eq, and, asc, gte } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import {
  chatRoom,
  chatAllow,
  chatParticipant,
  chatMessage,
  post,
  communityMember,
  user as userTable,
} from "../../db/schema";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import { sendChatMessageSchema } from "../../lib/validation";

// /api/chat : 使い捨てチャット（15分限定・グループ専用）
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

interface Access {
  roomId: string;
  endsAt: Date;
  restricted: boolean;
  communityId: string;
  title: string;
  authorId: string;
  ended: boolean;
  isMember: boolean;
  allowed: boolean; // 入室資格（メンバー かつ 限定なし/許可済み/作者）
}

// ルームの基本情報とアクセス権をまとめて判定する。
async function access(db: AppEnv["Variables"]["db"], meId: string, postId: string): Promise<Access | null> {
  const rows = await db
    .select({
      roomId: chatRoom.id,
      endsAt: chatRoom.endsAt,
      restricted: chatRoom.restricted,
      communityId: chatRoom.communityId,
      title: post.title,
      authorId: post.authorId,
    })
    .from(chatRoom)
    .innerJoin(post, eq(chatRoom.postId, post.id))
    .where(eq(chatRoom.postId, postId))
    .limit(1);
  const r = rows[0];
  if (!r) return null;

  const mem = await db
    .select({ id: communityMember.id })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, r.communityId), eq(communityMember.userId, meId)))
    .limit(1);
  const isMember = mem.length > 0;

  let allowed = isMember && (!r.restricted || r.authorId === meId);
  if (isMember && r.restricted && !allowed) {
    const a = await db
      .select({ id: chatAllow.id })
      .from(chatAllow)
      .where(and(eq(chatAllow.roomId, r.roomId), eq(chatAllow.userId, meId)))
      .limit(1);
    allowed = a.length > 0;
  }

  return {
    roomId: r.roomId,
    endsAt: r.endsAt,
    restricted: r.restricted,
    communityId: r.communityId,
    title: r.title,
    authorId: r.authorId,
    ended: Date.now() >= r.endsAt.getTime(),
    isMember,
    allowed,
  };
}

async function listParticipants(db: AppEnv["Variables"]["db"], roomId: string) {
  return db
    .select({ username: userTable.username, name: userTable.name, image: userTable.image })
    .from(chatParticipant)
    .innerJoin(userTable, eq(chatParticipant.userId, userTable.id))
    .where(eq(chatParticipant.roomId, roomId))
    .orderBy(asc(chatParticipant.joinedAt));
}

// 状態取得（?after= で差分メッセージのみ、ポーリング用）
app.get("/:postId", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const ax = await access(db, me.id, c.req.param("postId"));
  if (!ax) return c.json({ error: "チャットが見つかりません" }, 404);

  const participants = await listParticipants(db, ax.roomId);
  const isParticipant = participants.some((p) => p.username === me.username);

  // メッセージは入室資格のある人のみ閲覧可（非資格メンバーは終了後の要約のみ見える）
  let messages: Array<{ id: string; body: string; fromMe: boolean; senderName: string; senderImage: string | null; createdAt: Date }> = [];
  if (ax.allowed) {
    const afterParam = c.req.query("after");
    const after = afterParam ? new Date(afterParam) : null;
    const validAfter = after && !isNaN(after.getTime()) ? after : null;
    const rows = await db
      .select({
        id: chatMessage.id,
        body: chatMessage.body,
        senderId: chatMessage.senderId,
        createdAt: chatMessage.createdAt,
        senderName: userTable.username,
        senderImage: userTable.image,
      })
      .from(chatMessage)
      .innerJoin(userTable, eq(chatMessage.senderId, userTable.id))
      .where(
        validAfter
          ? and(eq(chatMessage.roomId, ax.roomId), gte(chatMessage.createdAt, validAfter))
          : eq(chatMessage.roomId, ax.roomId),
      )
      .orderBy(asc(chatMessage.createdAt))
      .limit(200);
    messages = rows.map((r) => ({
      id: r.id,
      body: r.body,
      fromMe: r.senderId === me.id,
      senderName: r.senderName,
      senderImage: r.senderImage,
      createdAt: r.createdAt,
    }));
  }

  return c.json({
    title: ax.title,
    endsAt: ax.endsAt,
    ended: ax.ended,
    restricted: ax.restricted,
    isMember: ax.isMember,
    canJoin: ax.allowed && !ax.ended,
    canView: ax.allowed,
    isParticipant,
    participants,
    messages,
  });
});

// 入室
app.post("/:postId/join", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const ax = await access(db, me.id, c.req.param("postId"));
  if (!ax) return c.json({ error: "チャットが見つかりません" }, 404);
  if (ax.ended) return c.json({ error: "このチャットは終了しました" }, 403);
  if (!ax.allowed) return c.json({ error: "このチャットには参加できません" }, 403);
  await db
    .insert(chatParticipant)
    .values({ id: genId("cpart"), roomId: ax.roomId, userId: me.id })
    .onConflictDoNothing();
  return c.json({ ok: true });
});

// 退出（参加者から外す。投稿・チャット自体は残る）
app.post("/:postId/leave", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const ax = await access(db, me.id, c.req.param("postId"));
  if (!ax) return c.json({ error: "チャットが見つかりません" }, 404);
  // 退出は参加者から外れるだけ。投稿者が抜けてもチャット自体は終了しない（15分の時間切れで終了）。
  await db
    .delete(chatParticipant)
    .where(and(eq(chatParticipant.roomId, ax.roomId), eq(chatParticipant.userId, me.id)));
  return c.json({ ok: true });
});

// 発言（未入室なら自動入室）
app.post("/:postId/message", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const ax = await access(db, me.id, c.req.param("postId"));
  if (!ax) return c.json({ error: "チャットが見つかりません" }, 404);
  if (ax.ended) return c.json({ error: "このチャットは終了しました" }, 403);
  if (!ax.allowed) return c.json({ error: "このチャットには参加できません" }, 403);

  const rl = await rateLimit(c.env.KV, `chat:${me.id}`, 60, 60);
  if (!rl.ok) return c.json({ error: "送信が多すぎます。少し待ってください" }, 429);

  const parsed = sendChatMessageSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  await db
    .insert(chatParticipant)
    .values({ id: genId("cpart"), roomId: ax.roomId, userId: me.id })
    .onConflictDoNothing();

  const now = new Date();
  const msgId = genId("cmsg");
  await db.insert(chatMessage).values({
    id: msgId,
    roomId: ax.roomId,
    senderId: me.id,
    body: parsed.data.body,
    createdAt: now,
  });

  return c.json({
    ok: true,
    message: {
      id: msgId,
      body: parsed.data.body,
      fromMe: true,
      senderName: me.username,
      senderImage: (me as any).image ?? null,
      createdAt: now,
    },
  });
});

export default app;
