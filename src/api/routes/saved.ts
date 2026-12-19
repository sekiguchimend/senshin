import { Hono } from "hono";
import { eq, and, desc, inArray } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { saved, post, comment } from "../../db/schema";
import { genId } from "../../lib/utils";
import { recordAffinity } from "../../lib/feed-signals";

// /api/saved : 投稿/コメントの保存（ブックマーク）トグル
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

// 保存のオン/オフを切り替え
app.post("/:targetType/:targetId", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const targetType = c.req.param("targetType");
  const targetId = c.req.param("targetId");
  if (targetType !== "post" && targetType !== "comment") {
    return c.json({ error: "対象が不正です" }, 400);
  }

  const existing = await db
    .select({ id: saved.id })
    .from(saved)
    .where(and(eq(saved.userId, me.id), eq(saved.targetType, targetType), eq(saved.targetId, targetId)))
    .limit(1);

  if (existing.length) {
    await db.delete(saved).where(eq(saved.id, existing[0].id));
    return c.json({ saved: false });
  }

  // 対象が存在し削除されていないことを確認（存在しないIDの保存を防ぐ）
  const tbl = targetType === "post" ? post : comment;
  const tgt = await db
    .select({ id: tbl.id })
    .from(tbl)
    .where(and(eq(tbl.id, targetId), eq(tbl.isDeleted, false)))
    .limit(1);
  if (!tgt.length) return c.json({ error: "対象が見つかりません" }, 404);

  await db
    .insert(saved)
    .values({ id: genId("save"), userId: me.id, targetType, targetId })
    .onConflictDoNothing();

  // 興味の親和性を更新（保存=最も強い関心シグナル）。投稿のみ・best-effort。
  if (targetType === "post") {
    const prow = await db.select({ cid: post.communityId }).from(post).where(eq(post.id, targetId)).limit(1);
    if (prow[0]?.cid) await recordAffinity(db, me.id, prow[0].cid, "save");
  }
  return c.json({ saved: true });
});

// 保存した投稿ID一覧（任意: 保存ページ用）
app.get("/", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rows = await db
    .select({ targetType: saved.targetType, targetId: saved.targetId, createdAt: saved.createdAt })
    .from(saved)
    .where(eq(saved.userId, me.id))
    .orderBy(desc(saved.createdAt))
    .limit(100);

  // 削除済みの対象は除外（一括取得で判定）
  const postIds = rows.filter((r) => r.targetType === "post").map((r) => r.targetId);
  const commentIds = rows.filter((r) => r.targetType === "comment").map((r) => r.targetId);
  const alive = new Set<string>();
  if (postIds.length) {
    const ps = await db.select({ id: post.id }).from(post).where(and(inArray(post.id, postIds), eq(post.isDeleted, false)));
    for (const p of ps) alive.add(p.id);
  }
  if (commentIds.length) {
    const cs = await db.select({ id: comment.id }).from(comment).where(and(inArray(comment.id, commentIds), eq(comment.isDeleted, false)));
    for (const cm of cs) alive.add(cm.id);
  }
  const items = rows.filter((r) => alive.has(r.targetId));
  return c.json({ items });
});

export default app;
