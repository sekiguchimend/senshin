import { Hono } from "hono";
import { eq, desc, and, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { report, post, comment, communityMember, user as userTable } from "../../db/schema";
import { reportSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import { isModerator, logMod } from "../permissions";

// 通報対象が属するグループIDを解決する
async function targetCommunityId(
  db: AppEnv["Variables"]["db"],
  targetType: string,
  targetId: string,
): Promise<string | null> {
  if (targetType === "post") {
    const p = await db.select({ cid: post.communityId }).from(post).where(eq(post.id, targetId)).limit(1);
    return p[0]?.cid ?? null;
  }
  const cm = await db.select({ postId: comment.postId }).from(comment).where(eq(comment.id, targetId)).limit(1);
  if (!cm[0]) return null;
  const p = await db.select({ cid: post.communityId }).from(post).where(eq(post.id, cm[0].postId)).limit(1);
  return p[0]?.cid ?? null;
}

// /api/reports
const app = new Hono<AppEnv>();

// 通報する
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `report:${u.id}`, 10, 60);
  if (!rl.ok) return c.json({ error: "通報が多すぎます" }, 429);

  const body = await c.req.json().catch(() => ({}));
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const { targetType, targetId, reason } = parsed.data;

  // 対象存在チェック（削除済みは通報不可）
  const table = targetType === "post" ? post : comment;
  const exists = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, targetId), eq(table.isDeleted, false)))
    .limit(1);
  if (!exists.length) return c.json({ error: "対象が見つかりません" }, 404);

  await db.insert(report).values({
    id: genId("rpt"),
    reporterId: u.id,
    targetType,
    targetId,
    reason,
  });
  return c.json({ ok: true }, 201);
});

// 通報一覧（モデレーター向け。自分がモデレーターを務めるグループの通報のみ返す簡易版）
app.get("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;

  // ユーザーがモデレーターのグループ一覧
  const modCommunities = await db
    .select({ communityId: communityMember.communityId })
    .from(communityMember)
    .where(and(eq(communityMember.userId, u.id), eq(communityMember.role, "moderator")));

  if (!modCommunities.length) {
    return c.json({ reports: [] });
  }
  const modSet = new Set(modCommunities.map((m) => m.communityId));

  // open な通報を取得し、対象がモデレーター管轄グループのものに絞る
  const rows = await db
    .select()
    .from(report)
    .where(eq(report.status, "open"))
    .orderBy(desc(report.createdAt))
    .limit(200);

  // 対象(投稿/コメント)・親投稿・通報者を、それぞれ1クエリで一括取得（N+1回避）
  const postIds = [...new Set(rows.filter((r) => r.targetType === "post").map((r) => r.targetId))];
  const commentIds = [...new Set(rows.filter((r) => r.targetType === "comment").map((r) => r.targetId))];
  const reporterIds = [...new Set(rows.map((r) => r.reporterId))];

  const postMap = new Map<string, { communityId: string; title: string | null; body: string | null; isDeleted: boolean; authorName: string }>();
  if (postIds.length) {
    const prows = await db
      .select({ id: post.id, communityId: post.communityId, title: post.title, body: post.body, isDeleted: post.isDeleted, authorName: userTable.username })
      .from(post)
      .innerJoin(userTable, eq(post.authorId, userTable.id))
      .where(inArray(post.id, postIds));
    for (const p of prows) postMap.set(p.id, p);
  }

  const commentMap = new Map<string, { postId: string; body: string | null; isDeleted: boolean; authorName: string }>();
  const commentPostIds = new Set<string>();
  if (commentIds.length) {
    const crows = await db
      .select({ id: comment.id, postId: comment.postId, body: comment.body, isDeleted: comment.isDeleted, authorName: userTable.username })
      .from(comment)
      .innerJoin(userTable, eq(comment.authorId, userTable.id))
      .where(inArray(comment.id, commentIds));
    for (const cm of crows) {
      commentMap.set(cm.id, cm);
      commentPostIds.add(cm.postId);
    }
  }

  const postCommunityMap = new Map<string, string>();
  if (commentPostIds.size) {
    const prows2 = await db
      .select({ id: post.id, communityId: post.communityId })
      .from(post)
      .where(inArray(post.id, [...commentPostIds]));
    for (const p of prows2) postCommunityMap.set(p.id, p.communityId);
  }

  const reporterMap = new Map<string, string>();
  if (reporterIds.length) {
    const us = await db.select({ id: userTable.id, username: userTable.username }).from(userTable).where(inArray(userTable.id, reporterIds));
    for (const u of us) reporterMap.set(u.id, u.username);
  }

  const enriched = [];
  for (const r of rows) {
    let communityId: string | null = null;
    let preview: { title: string | null; body: string | null; authorName: string | null; isDeleted: boolean } = {
      title: null,
      body: null,
      authorName: null,
      isDeleted: false,
    };
    if (r.targetType === "post") {
      const p = postMap.get(r.targetId);
      if (p) {
        communityId = p.communityId;
        preview = { title: p.title, body: p.body, authorName: p.authorName, isDeleted: p.isDeleted };
      }
    } else {
      const cm = commentMap.get(r.targetId);
      if (cm) {
        communityId = postCommunityMap.get(cm.postId) ?? null;
        preview = { title: null, body: cm.body, authorName: cm.authorName, isDeleted: cm.isDeleted };
      }
    }
    if (communityId && modSet.has(communityId)) {
      enriched.push({ ...r, communityId, preview, reporterName: reporterMap.get(r.reporterId) ?? null });
    }
  }

  return c.json({ reports: enriched });
});

// 通報を解決/却下（モデレーターのみ）。removeContent=true で対象を論理削除も行う。
const resolveSchema = z.object({
  action: z.enum(["resolve", "dismiss"]),
  removeContent: z.boolean().optional(),
});
app.patch("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const parsed = resolveSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  const rows = await db.select().from(report).where(eq(report.id, id)).limit(1);
  if (!rows.length) return c.json({ error: "通報が見つかりません" }, 404);
  const r = rows[0];

  const communityId = await targetCommunityId(db, r.targetType, r.targetId);
  if (!communityId || !(await isModerator(db, communityId, u.id))) {
    return c.json({ error: "権限がありません" }, 403);
  }

  // 任意: 対象コンテンツを論理削除し、カルマを戻す
  if (parsed.data.removeContent) {
    if (r.targetType === "post") {
      const p = await db.select({ score: post.score, authorId: post.authorId, isDeleted: post.isDeleted }).from(post).where(eq(post.id, r.targetId)).limit(1);
      if (p[0] && !p[0].isDeleted) {
        await db.update(post).set({ isDeleted: true }).where(eq(post.id, r.targetId));
        const delta = p[0].score - 1;
        if (delta !== 0) await db.update(userTable).set({ postKarma: sql`${userTable.postKarma} - ${delta}` }).where(eq(userTable.id, p[0].authorId));
      }
    } else {
      const cm = await db.select({ score: comment.score, authorId: comment.authorId, postId: comment.postId, isDeleted: comment.isDeleted }).from(comment).where(eq(comment.id, r.targetId)).limit(1);
      if (cm[0] && !cm[0].isDeleted) {
        await db.update(comment).set({ isDeleted: true, body: "[削除されました]" }).where(eq(comment.id, r.targetId));
        await db.update(post).set({ commentCount: sql`max(${post.commentCount} - 1, 0)` }).where(eq(post.id, cm[0].postId));
        const delta = cm[0].score - 1;
        if (delta !== 0) await db.update(userTable).set({ commentKarma: sql`${userTable.commentKarma} - ${delta}` }).where(eq(userTable.id, cm[0].authorId));
      }
    }
    await logMod(db, { communityId, modId: u.id, action: r.targetType === "post" ? "remove_post" : "remove_comment", targetType: r.targetType, targetId: r.targetId, detail: `通報対応: ${r.reason}` });
  }

  const newStatus = parsed.data.action === "resolve" ? "resolved" : "dismissed";
  await db.update(report).set({ status: newStatus, handledBy: u.id, resolvedAt: new Date() }).where(eq(report.id, id));
  // 同じ対象の他の open な通報もまとめて解決にする
  await db.update(report).set({ status: newStatus, handledBy: u.id, resolvedAt: new Date() })
    .where(and(eq(report.targetType, r.targetType), eq(report.targetId, r.targetId), eq(report.status, "open")));
  await logMod(db, { communityId, modId: u.id, action: "resolve_report", targetType: r.targetType, targetId: r.targetId, detail: newStatus });

  return c.json({ ok: true, status: newStatus });
});

export default app;
