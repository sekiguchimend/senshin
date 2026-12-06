import { Hono } from "hono";
import { eq, and, asc } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { wikiPage, community } from "../../db/schema";
import { genId } from "../../lib/utils";
import { isModerator, logMod } from "../permissions";

// /api/wiki
const app = new Hono<AppEnv>();

async function findCommunity(db: AppEnv["Variables"]["db"], slug: string) {
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  return rows[0] ?? null;
}

const pageSchema = z.object({
  title: z.string().trim().min(1).max(150),
  content: z.string().max(100000).default(""),
});
// wiki ページの slug（index 等）
const wikiSlug = z.string().min(1).max(60).regex(/^[a-z0-9_-]+$/);

// ページ一覧（公開）
app.get("/:slug", async (c) => {
  const db = c.get("db");
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const rows = await db
    .select({ slug: wikiPage.slug, title: wikiPage.title, updatedAt: wikiPage.updatedAt })
    .from(wikiPage)
    .where(eq(wikiPage.communityId, cm.id))
    .orderBy(asc(wikiPage.slug));
  return c.json({ pages: rows });
});

// 1ページ取得（公開）
app.get("/:slug/:page", async (c) => {
  const db = c.get("db");
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const rows = await db
    .select()
    .from(wikiPage)
    .where(and(eq(wikiPage.communityId, cm.id), eq(wikiPage.slug, c.req.param("page"))))
    .limit(1);
  if (!rows.length) return c.json({ page: null });
  return c.json({ page: rows[0] });
});

// ページ作成/更新（モデレーターのみ）
app.put("/:slug/:page", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, me.id))) return c.json({ error: "権限がありません" }, 403);
  const pageSlug = c.req.param("page");
  if (!wikiSlug.safeParse(pageSlug).success) return c.json({ error: "ページ名が不正です" }, 400);
  const parsed = pageSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const existing = await db
    .select({ id: wikiPage.id })
    .from(wikiPage)
    .where(and(eq(wikiPage.communityId, cm.id), eq(wikiPage.slug, pageSlug)))
    .limit(1);
  if (existing.length) {
    await db
      .update(wikiPage)
      .set({ title: parsed.data.title, content: parsed.data.content, updatedBy: me.id, updatedAt: new Date() })
      .where(eq(wikiPage.id, existing[0].id));
  } else {
    await db.insert(wikiPage).values({
      id: genId("wiki"),
      communityId: cm.id,
      slug: pageSlug,
      title: parsed.data.title,
      content: parsed.data.content,
      updatedBy: me.id,
    }).onConflictDoNothing();
  }
  await logMod(db, { communityId: cm.id, modId: me.id, action: "edit_wiki", targetType: "wiki", targetId: pageSlug });
  return c.json({ ok: true });
});

// ページ削除（モデレーターのみ）
app.delete("/:slug/:page", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, me.id))) return c.json({ error: "権限がありません" }, 403);
  await db.delete(wikiPage).where(and(eq(wikiPage.communityId, cm.id), eq(wikiPage.slug, c.req.param("page"))));
  return c.json({ ok: true });
});

export default app;
