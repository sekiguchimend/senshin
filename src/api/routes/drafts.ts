import { Hono } from "hono";
import { eq, and, desc } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { draft } from "../../db/schema";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";

// /api/drafts : 投稿の下書き
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

const draftSchema = z.object({
  id: z.string().optional(),
  communitySlug: z.string().max(30).optional().nullable(),
  type: z.enum(["text", "link", "image", "poll"]).default("text"),
  title: z.string().max(300).optional().nullable(),
  body: z.string().max(40000).optional().nullable(),
  url: z.string().max(2000).optional().nullable(),
  imageKey: z.string().max(300).optional().nullable(),
});

// 一覧
app.get("/", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rows = await db
    .select()
    .from(draft)
    .where(eq(draft.userId, me.id))
    .orderBy(desc(draft.updatedAt))
    .limit(50);
  return c.json({ drafts: rows });
});

// 作成 or 更新（id があれば更新）
app.post("/", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `draft:${me.id}`, 60, 60);
  if (!rl.ok) return c.json({ error: "保存が多すぎます" }, 429);
  const parsed = draftSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const d = parsed.data;

  if (d.id) {
    const existing = await db
      .select({ id: draft.id })
      .from(draft)
      .where(and(eq(draft.id, d.id), eq(draft.userId, me.id)))
      .limit(1);
    if (!existing.length) return c.json({ error: "下書きが見つかりません" }, 404);
    await db
      .update(draft)
      .set({
        communitySlug: d.communitySlug ?? null,
        type: d.type,
        title: d.title ?? null,
        body: d.body ?? null,
        url: d.url ?? null,
        imageKey: d.imageKey ?? null,
        updatedAt: new Date(),
      })
      .where(eq(draft.id, d.id));
    return c.json({ id: d.id });
  }

  const id = genId("draft");
  await db.insert(draft).values({
    id,
    userId: me.id,
    communitySlug: d.communitySlug ?? null,
    type: d.type,
    title: d.title ?? null,
    body: d.body ?? null,
    url: d.url ?? null,
    imageKey: d.imageKey ?? null,
  });
  return c.json({ id }, 201);
});

// 削除
app.delete("/:id", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  await db.delete(draft).where(and(eq(draft.id, c.req.param("id")), eq(draft.userId, me.id)));
  return c.json({ ok: true });
});

export default app;
