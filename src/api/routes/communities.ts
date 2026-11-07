import { Hono } from "hono";
import { eq, and, desc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { community, communityMember } from "../../db/schema";
import { createCommunitySchema } from "../../lib/validation";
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
  const { slug, title, description } = parsed.data;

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
