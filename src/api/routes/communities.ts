import { Hono } from "hono";
import { eq, and, desc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { community, communityMember } from "../../db/schema";
import { createCommunitySchema, updateCommunitySchema } from "../../lib/validation";
import { genId } from "../../lib/utils";

const app = new Hono<AppEnv>();

// グループ一覧
app.get("/", async (c) => {
  const db = c.get("db");
  const rows = await db
    .select()
    .from(community)
    .orderBy(desc(community.memberCount))
    .limit(100);
  return c.json({ communities: rows });
});

// グループ作成
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await c.req.json().catch(() => ({}));
  const parsed = createCommunitySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です", details: parsed.error.flatten() }, 400);
  }
  const { slug, title, description, iconImage, bannerImage } = parsed.data;

  // slug 重複チェック
  const existing = await db
    .select({ id: community.id })
    .from(community)
    .where(eq(community.slug, slug))
    .limit(1);
  if (existing.length) {
    return c.json({ error: "この slug は既に使われています" }, 409);
  }

  const id = genId("cmty");
  await db.insert(community).values({
    id,
    slug,
    title,
    description: description ?? null,
    iconImage: iconImage ?? null,
    bannerImage: bannerImage ?? null,
    createdBy: user.id,
    memberCount: 1,
  });
  // 作成者を moderator として自動参加させる
  await db.insert(communityMember).values({
    id: genId("mbr"),
    communityId: id,
    userId: user.id,
    role: "moderator",
  });

  const created = await db.select().from(community).where(eq(community.id, id)).limit(1);
  return c.json({ community: created[0] }, 201);
});

// グループ詳細
app.get("/:slug", async (c) => {
  const db = c.get("db");
  const slug = c.req.param("slug");
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  if (!rows.length) return c.json({ error: "グループが見つかりません" }, 404);

  const cm = rows[0];
  // 現在ユーザーの購読状態
  const user = c.get("user");
  let membership = null;
  if (user) {
    const mem = await db
      .select()
      .from(communityMember)
      .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)))
      .limit(1);
    membership = mem[0] ?? null;
  }
  return c.json({ community: cm, membership });
});

// グループ編集（モデレーターのみ）: タイトル・説明・アイコン・バナー
app.patch("/:slug", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const parsed = updateCommunitySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です", details: parsed.error.flatten() }, 400);
  }

  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  if (!rows.length) return c.json({ error: "グループが見つかりません" }, 404);
  const cm = rows[0];

  // 権限: モデレーターのみ編集可
  const mem = await db
    .select({ role: communityMember.role })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)))
    .limit(1);
  if (!mem.length || mem[0].role !== "moderator") {
    return c.json({ error: "編集する権限がありません" }, 403);
  }

  const { title, description, iconImage, bannerImage } = parsed.data;
  const patch: Record<string, unknown> = {};
  if (title !== undefined) patch.title = title;
  if (description !== undefined) patch.description = description ?? null;
  if (iconImage !== undefined) patch.iconImage = iconImage ?? null;
  if (bannerImage !== undefined) patch.bannerImage = bannerImage ?? null;
  if (Object.keys(patch).length) {
    await db.update(community).set(patch).where(eq(community.id, cm.id));
  }

  const updated = await db.select().from(community).where(eq(community.id, cm.id)).limit(1);
  return c.json({ community: updated[0] });
});

// 購読
app.post("/:slug/join", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const slug = c.req.param("slug");
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  if (!rows.length) return c.json({ error: "グループが見つかりません" }, 404);
  const cm = rows[0];

  const existing = await db
    .select()
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)))
    .limit(1);
  if (existing.length) {
    return c.json({ ok: true, alreadyMember: true });
  }
  await db.insert(communityMember).values({
    id: genId("mbr"),
    communityId: cm.id,
    userId: user.id,
    role: "member",
  });
  await db
    .update(community)
    .set({ memberCount: sql`${community.memberCount} + 1` })
    .where(eq(community.id, cm.id));
  return c.json({ ok: true });
});

// 購読解除
app.post("/:slug/leave", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const slug = c.req.param("slug");
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  if (!rows.length) return c.json({ error: "グループが見つかりません" }, 404);
  const cm = rows[0];

  const existing = await db
    .select()
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)))
    .limit(1);
  if (!existing.length) return c.json({ ok: true, alreadyMember: false });

  await db
    .delete(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)));
  await db
    .update(community)
    .set({ memberCount: sql`max(${community.memberCount} - 1, 0)` })
    .where(eq(community.id, cm.id));
  return c.json({ ok: true });
});

export default app;
