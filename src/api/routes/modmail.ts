import { Hono } from "hono";
import { eq, and, or, desc, asc } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { modmailThread, modmailMessage, community, user as userTable } from "../../db/schema";
import { genId } from "../../lib/utils";
import { isModerator } from "../permissions";
import { rateLimit } from "../../lib/ratelimit";

// /api/modmail
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

async function findCommunity(db: AppEnv["Variables"]["db"], slug: string) {
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  return rows[0] ?? null;
}

const createSchema = z.object({ subject: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(4000) });
const replySchema = z.object({ body: z.string().trim().min(1).max(4000) });

// スレッド一覧。mod は全件、一般ユーザーは自分のスレッドのみ。
app.get("/:slug", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const mod = await isModerator(db, cm.id, me.id);
  const rows = await db
    .select({ id: modmailThread.id, subject: modmailThread.subject, lastMessageAt: modmailThread.lastMessageAt, username: userTable.username })
    .from(modmailThread)
    .innerJoin(userTable, eq(modmailThread.userId, userTable.id))
    .where(mod ? eq(modmailThread.communityId, cm.id) : and(eq(modmailThread.communityId, cm.id), eq(modmailThread.userId, me.id)))
    .orderBy(desc(modmailThread.lastMessageAt))
    .limit(100);
  return c.json({ threads: rows, isMod: mod });
});

// スレッド作成（一般ユーザー → mod）
app.post("/:slug", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const rl = await rateLimit(c.env.KV, `modmail:${me.id}`, 5, 300);
  if (!rl.ok) return c.json({ error: "送信が多すぎます" }, 429);
  const parsed = createSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const threadId = genId("mmt");
  await db.insert(modmailThread).values({ id: threadId, communityId: cm.id, userId: me.id, subject: parsed.data.subject });
  await db.insert(modmailMessage).values({ id: genId("mmm"), threadId, senderId: me.id, isModReply: false, body: parsed.data.body });
  return c.json({ ok: true, threadId }, 201);
});

// スレッドのメッセージ取得（本人 or mod）
app.get("/thread/:threadId", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const t = await db.select().from(modmailThread).where(eq(modmailThread.id, c.req.param("threadId"))).limit(1);
  if (!t.length) return c.json({ error: "見つかりません" }, 404);
  const thread = t[0];
  const mod = await isModerator(db, thread.communityId, me.id);
  if (thread.userId !== me.id && !mod) return c.json({ error: "権限がありません" }, 403);

  const msgs = await db
    .select({ id: modmailMessage.id, senderId: modmailMessage.senderId, isModReply: modmailMessage.isModReply, body: modmailMessage.body, createdAt: modmailMessage.createdAt, username: userTable.username })
    .from(modmailMessage)
    .innerJoin(userTable, eq(modmailMessage.senderId, userTable.id))
    .where(eq(modmailMessage.threadId, thread.id))
    .orderBy(asc(modmailMessage.createdAt));
  return c.json({ thread: { id: thread.id, subject: thread.subject }, messages: msgs, isMod: mod });
});

// 返信（本人 or mod）
app.post("/thread/:threadId", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const t = await db.select().from(modmailThread).where(eq(modmailThread.id, c.req.param("threadId"))).limit(1);
  if (!t.length) return c.json({ error: "見つかりません" }, 404);
  const thread = t[0];
  const mod = await isModerator(db, thread.communityId, me.id);
  if (thread.userId !== me.id && !mod) return c.json({ error: "権限がありません" }, 403);
  const rl = await rateLimit(c.env.KV, `modmailreply:${me.id}`, 30, 60);
  if (!rl.ok) return c.json({ error: "送信が多すぎます" }, 429);
  const parsed = replySchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const id = genId("mmm");
  await db.insert(modmailMessage).values({ id, threadId: thread.id, senderId: me.id, isModReply: mod, body: parsed.data.body });
  await db.update(modmailThread).set({ lastMessageAt: new Date() }).where(eq(modmailThread.id, thread.id));
  return c.json({ ok: true, id });
});

export default app;
