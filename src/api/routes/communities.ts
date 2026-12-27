import { Hono } from "hono";
import { eq, and, desc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { community, communityMember, communityRule, ban, flair, post, user as userTable } from "../../db/schema";
import {
  createCommunitySchema,
  updateCommunitySchema,
  createRuleSchema,
  updateRuleSchema,
  createFlairSchema,
  banSchema,
  modUserSchema,
} from "../../lib/validation";
import { genId } from "../../lib/utils";
import { isModerator, logMod } from "../permissions";
import { asc } from "drizzle-orm";
import { rateLimit } from "../../lib/ratelimit";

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
  const rl = await rateLimit(c.env.KV, `community:${user.id}`, 5, 3600);
  if (!rl.ok) return c.json({ error: "グループ作成が多すぎます。しばらく待ってください" }, 429);
  const body = await c.req.json().catch(() => ({}));
  const parsed = createCommunitySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です" }, 400);
  }
  const { slug, title, description, iconImage, bannerImage, visibility } = parsed.data;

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
    visibility: visibility ?? "public",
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
    return c.json({ error: "入力が不正です" }, 400);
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

  const { title, description, iconImage, bannerImage, visibility } = parsed.data;
  const patch: Record<string, unknown> = {};
  if (title !== undefined) patch.title = title;
  if (description !== undefined) patch.description = description ?? null;
  if (iconImage !== undefined) patch.iconImage = iconImage ?? null;
  if (bannerImage !== undefined) patch.bannerImage = bannerImage ?? null;
  if (visibility !== undefined) patch.visibility = visibility;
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
  // 競合時は no-op。実際に挿入された時だけ memberCount を増やす
  const inserted = await db
    .insert(communityMember)
    .values({
      id: genId("mbr"),
      communityId: cm.id,
      userId: user.id,
      role: "member",
    })
    .onConflictDoNothing()
    .returning({ id: communityMember.id });
  if (inserted.length) {
    await db
      .update(community)
      .set({ memberCount: sql`${community.memberCount} + 1` })
      .where(eq(community.id, cm.id));
  }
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

  // 最後のモデレーターは離脱できない（グループが管理不能になるため）
  if (existing[0].role === "moderator") {
    const mods = await db
      .select({ c: sql<number>`count(*)` })
      .from(communityMember)
      .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.role, "moderator")));
    if (Number(mods[0]?.c ?? 0) <= 1) {
      return c.json({ error: "最後のモデレーターは離脱できません。先に別のモデレーターを追加してください" }, 400);
    }
  }

  await db
    .delete(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, user.id)));
  await db
    .update(community)
    .set({ memberCount: sql`max(${community.memberCount} - 1, 0)` })
    .where(eq(community.id, cm.id));
  return c.json({ ok: true });
});

// slug からグループ行を取得するヘルパ
async function findCommunity(db: AppEnv["Variables"]["db"], slug: string) {
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  return rows[0] ?? null;
}

// ───────────── モデレーター管理 ─────────────

// モデレーター一覧（管理用。モデレーターのみ）
app.get("/:slug/mods", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const rows = await db
    .select({ userId: communityMember.userId, username: userTable.username, image: userTable.image, role: communityMember.role })
    .from(communityMember)
    .innerJoin(userTable, eq(communityMember.userId, userTable.id))
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.role, "moderator")));
  return c.json({ mods: rows });
});

// メンバー検索（モデレーターのみ）。BAN/モデレーター追加のサジェスト用。
app.get("/:slug/members", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const q = (c.req.query("q") ?? "").trim();
  if (q) {
    // 前方一致をレンジ比較で表現（LIKE のワイルドカード _ /% を避ける）。
    // `collate nocase` で user_username_ci_idx を使ったレンジスキャンにし、全走査を避ける。
    // user 側を起点にインデックスで前方一致を絞り、メンバーシップは uniq(communityId,userId) で結合解決。
    const rows = await db
      .select({ userId: userTable.id, username: userTable.username, image: userTable.image, role: communityMember.role })
      .from(userTable)
      .innerJoin(
        communityMember,
        and(eq(communityMember.userId, userTable.id), eq(communityMember.communityId, cm.id)),
      )
      .where(and(sql`${userTable.username} >= ${q} collate nocase`, sql`${userTable.username} < ${q + "￿"} collate nocase`))
      .orderBy(asc(userTable.username))
      .limit(8);
    return c.json({ members: rows });
  }
  // 空クエリ（フォーカス直後）: メンバー先頭を少数だけ。
  const rows = await db
    .select({ userId: communityMember.userId, username: userTable.username, image: userTable.image, role: communityMember.role })
    .from(communityMember)
    .innerJoin(userTable, eq(communityMember.userId, userTable.id))
    .where(eq(communityMember.communityId, cm.id))
    .orderBy(asc(userTable.username))
    .limit(8);
  return c.json({ members: rows });
});

// 使い捨てチャットの参加者選択用: グループメンバーをプレフィックス検索（メンバーなら誰でも利用可）。
app.get("/:slug/member-search", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const mem = await db
    .select({ id: communityMember.id })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, u.id)))
    .limit(1);
  if (!mem.length) return c.json({ error: "メンバーのみ利用できます" }, 403);
  const q = (c.req.query("q") ?? "").trim();
  const sel = db
    .select({ username: userTable.username, name: userTable.name, image: userTable.image })
    .from(userTable)
    .innerJoin(
      communityMember,
      and(eq(communityMember.userId, userTable.id), eq(communityMember.communityId, cm.id)),
    );
  const rows = q
    ? await sel
        .where(and(sql`${userTable.username} >= ${q} collate nocase`, sql`${userTable.username} < ${q + "￿"} collate nocase`))
        .orderBy(asc(userTable.username))
        .limit(8)
    : await sel.orderBy(asc(userTable.username)).limit(8);
  return c.json({ members: rows.filter((m) => m.username !== u.username) });
});

// モデレーターを追加（既存モデレーターのみ）。対象は未参加でもメンバーとして追加しモデレーター化。
app.post("/:slug/mods", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const parsed = modUserSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const target = await db.select({ id: userTable.id }).from(userTable).where(eq(userTable.username, parsed.data.username)).limit(1);
  if (!target.length) return c.json({ error: "ユーザーが見つかりません" }, 404);

  const existing = await db
    .select({ id: communityMember.id })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, target[0].id)))
    .limit(1);
  if (existing.length) {
    await db.update(communityMember).set({ role: "moderator" }).where(eq(communityMember.id, existing[0].id));
  } else {
    await db.insert(communityMember).values({ id: genId("mbr"), communityId: cm.id, userId: target[0].id, role: "moderator" }).onConflictDoNothing();
    await db.update(community).set({ memberCount: sql`${community.memberCount} + 1` }).where(eq(community.id, cm.id));
  }
  await logMod(db, { communityId: cm.id, modId: u.id, action: "add_mod", targetType: "user", targetId: target[0].id });
  return c.json({ ok: true });
});

// モデレーターを解除（既存モデレーターのみ。最後の1人は不可）
app.delete("/:slug/mods/:userId", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const targetId = c.req.param("userId");

  const mods = await db
    .select({ c: sql<number>`count(*)` })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.role, "moderator")));
  if (Number(mods[0]?.c ?? 0) <= 1) {
    return c.json({ error: "最後のモデレーターは解除できません" }, 400);
  }
  await db
    .update(communityMember)
    .set({ role: "member" })
    .where(and(eq(communityMember.communityId, cm.id), eq(communityMember.userId, targetId)));
  await logMod(db, { communityId: cm.id, modId: u.id, action: "remove_mod", targetType: "user", targetId });
  return c.json({ ok: true });
});

// ───────────── BAN ─────────────

// BAN一覧（モデレーターのみ）
app.get("/:slug/bans", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const rows = await db
    .select({ id: ban.id, username: userTable.username, reason: ban.reason, until: ban.until, createdAt: ban.createdAt })
    .from(ban)
    .innerJoin(userTable, eq(ban.userId, userTable.id))
    .where(eq(ban.communityId, cm.id))
    .orderBy(asc(ban.createdAt));
  return c.json({ bans: rows });
});

// ユーザーをBAN（モデレーターのみ）
app.post("/:slug/ban", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const parsed = banSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const target = await db.select({ id: userTable.id }).from(userTable).where(eq(userTable.username, parsed.data.username)).limit(1);
  if (!target.length) return c.json({ error: "ユーザーが見つかりません" }, 404);
  if (await isModerator(db, cm.id, target[0].id)) return c.json({ error: "モデレーターはBANできません" }, 400);

  const until = parsed.data.days ? new Date(Date.now() + parsed.data.days * 86400000) : null;
  const existing = await db
    .select({ id: ban.id })
    .from(ban)
    .where(and(eq(ban.communityId, cm.id), eq(ban.userId, target[0].id)))
    .limit(1);
  if (existing.length) {
    await db.update(ban).set({ reason: parsed.data.reason ?? null, until, bannedBy: u.id }).where(eq(ban.id, existing[0].id));
  } else {
    await db.insert(ban).values({ id: genId("ban"), communityId: cm.id, userId: target[0].id, bannedBy: u.id, reason: parsed.data.reason ?? null, until }).onConflictDoNothing();
  }
  await logMod(db, { communityId: cm.id, modId: u.id, action: "ban_user", targetType: "user", targetId: target[0].id, detail: parsed.data.reason ?? null });
  return c.json({ ok: true });
});

// BAN解除（モデレーターのみ）
app.post("/:slug/unban", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const parsed = modUserSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const target = await db.select({ id: userTable.id }).from(userTable).where(eq(userTable.username, parsed.data.username)).limit(1);
  if (!target.length) return c.json({ error: "ユーザーが見つかりません" }, 404);
  await db.delete(ban).where(and(eq(ban.communityId, cm.id), eq(ban.userId, target[0].id)));
  await logMod(db, { communityId: cm.id, modId: u.id, action: "unban_user", targetType: "user", targetId: target[0].id });
  return c.json({ ok: true });
});

// ───────────── 投稿フレア ─────────────

// フレア一覧（公開）
app.get("/:slug/flairs", async (c) => {
  const db = c.get("db");
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const rows = await db
    .select({ id: flair.id, name: flair.name, color: flair.color })
    .from(flair)
    .where(eq(flair.communityId, cm.id))
    .orderBy(asc(flair.name));
  return c.json({ flairs: rows });
});

// フレア追加（モデレーターのみ）
app.post("/:slug/flairs", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const parsed = createFlairSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const id = genId("flair");
  await db.insert(flair).values({ id, communityId: cm.id, name: parsed.data.name, color: parsed.data.color ?? null });
  const created = await db.select().from(flair).where(eq(flair.id, id)).limit(1);
  return c.json({ flair: created[0] }, 201);
});

// フレア削除（モデレーターのみ）
app.delete("/:slug/flairs/:flairId", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, u.id))) return c.json({ error: "権限がありません" }, 403);
  const flairId = c.req.param("flairId");
  // 参照している投稿の flairId を外してから削除（ダングリング参照を残さない）
  await db.update(post).set({ flairId: null }).where(and(eq(post.flairId, flairId), eq(post.communityId, cm.id)));
  await db.delete(flair).where(and(eq(flair.id, flairId), eq(flair.communityId, cm.id)));
  return c.json({ ok: true });
});

// ───────────── グループルール ─────────────

// ルール一覧（公開・order 昇順）
app.get("/:slug/rules", async (c) => {
  const db = c.get("db");
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  const rows = await db
    .select()
    .from(communityRule)
    .where(eq(communityRule.communityId, cm.id))
    .orderBy(asc(communityRule.order), asc(communityRule.id));
  return c.json({ rules: rows });
});

// ルール追加（モデレーターのみ）
app.post("/:slug/rules", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, user.id))) {
    return c.json({ error: "権限がありません" }, 403);
  }
  const parsed = createRuleSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const cnt = await db
    .select({ n: sql<number>`count(*)` })
    .from(communityRule)
    .where(eq(communityRule.communityId, cm.id));
  const order = Number(cnt[0]?.n ?? 0);

  const id = genId("rule");
  await db.insert(communityRule).values({
    id,
    communityId: cm.id,
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    order,
  });
  const created = await db.select().from(communityRule).where(eq(communityRule.id, id)).limit(1);
  return c.json({ rule: created[0] }, 201);
});

// ルール編集（モデレーターのみ）
app.patch("/:slug/rules/:ruleId", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, user.id))) {
    return c.json({ error: "権限がありません" }, 403);
  }
  const parsed = updateRuleSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const ruleId = c.req.param("ruleId");
  const existing = await db
    .select({ id: communityRule.id })
    .from(communityRule)
    .where(and(eq(communityRule.id, ruleId), eq(communityRule.communityId, cm.id)))
    .limit(1);
  if (!existing.length) return c.json({ error: "ルールが見つかりません" }, 404);

  const patch: Record<string, unknown> = {};
  if (parsed.data.title !== undefined) patch.title = parsed.data.title;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description ?? null;
  if (parsed.data.order !== undefined) patch.order = parsed.data.order;
  if (Object.keys(patch).length) {
    await db.update(communityRule).set(patch).where(eq(communityRule.id, ruleId));
  }
  const updated = await db.select().from(communityRule).where(eq(communityRule.id, ruleId)).limit(1);
  return c.json({ rule: updated[0] });
});

// ルール削除（モデレーターのみ）
app.delete("/:slug/rules/:ruleId", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const cm = await findCommunity(db, c.req.param("slug"));
  if (!cm) return c.json({ error: "グループが見つかりません" }, 404);
  if (!(await isModerator(db, cm.id, user.id))) {
    return c.json({ error: "権限がありません" }, 403);
  }
  await db
    .delete(communityRule)
    .where(and(eq(communityRule.id, c.req.param("ruleId")), eq(communityRule.communityId, cm.id)));
  return c.json({ ok: true });
});

export default app;
