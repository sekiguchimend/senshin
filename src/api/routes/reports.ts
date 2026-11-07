import { Hono } from "hono";
import { eq, desc, and } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { report, post, comment, communityMember } from "../../db/schema";
import { reportSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";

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

  // 対象存在チェック
  const table = targetType === "post" ? post : comment;
  const exists = await db.select({ id: table.id }).from(table).where(eq(table.id, targetId)).limit(1);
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

  const filtered = [];
  for (const r of rows) {
    let communityId: string | null = null;
    if (r.targetType === "post") {
      const p = await db
        .select({ communityId: post.communityId })
        .from(post)
        .where(eq(post.id, r.targetId))
        .limit(1);
      communityId = p[0]?.communityId ?? null;
    } else {
      const cm = await db
        .select({ postId: comment.postId })
        .from(comment)
        .where(eq(comment.id, r.targetId))
        .limit(1);
      if (cm[0]) {
        const p = await db
          .select({ communityId: post.communityId })
          .from(post)
          .where(eq(post.id, cm[0].postId))
          .limit(1);
        communityId = p[0]?.communityId ?? null;
      }
    }
    if (communityId && modSet.has(communityId)) filtered.push({ ...r, communityId });
  }

  return c.json({ reports: filtered });
});

export default app;
