import { Hono } from "hono";
import { eq, and, desc, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { notification, user as userTable, post, community } from "../../db/schema";

// /api/notifications
const app = new Hono<AppEnv>();

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

// 通知から遷移先 URL を組み立てる
function buildUrl(n: {
  type: string;
  postId: string | null;
  targetType: string | null;
  targetId: string | null;
  actorName: string | null;
  postSlug?: string | null;
}): string {
  if (n.type === "follow" && n.actorName) return `/u/${n.actorName}`;
  if (n.type === "message" && n.actorName) return `/messages/${n.actorName}`;
  if (n.postId && n.postSlug) {
    const base = `/g/${n.postSlug}/${n.postId}`;
    return n.targetType === "comment" && n.targetId ? `${base}#comment-${n.targetId}` : base;
  }
  return "/notifications";
}

// 一覧
app.get("/", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const parsed = listQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "クエリが不正です" }, 400);
  const { page, limit } = parsed.data;
  const offset = (page - 1) * limit;

  const rows = await db
    .select({
      id: notification.id,
      type: notification.type,
      actorId: notification.actorId,
      targetType: notification.targetType,
      targetId: notification.targetId,
      postId: notification.postId,
      excerpt: notification.excerpt,
      count: notification.count,
      isRead: notification.isRead,
      createdAt: notification.createdAt,
      actorName: userTable.username,
      actorImage: userTable.image,
    })
    .from(notification)
    .leftJoin(userTable, eq(notification.actorId, userTable.id))
    .where(eq(notification.userId, me.id))
    .orderBy(desc(notification.createdAt))
    .limit(limit + 1)
    .offset(offset);

  const hasMore = rows.length > limit;
  const page_rows = rows.slice(0, limit);

  // postId → slug を一括解決
  const postIds = [...new Set(page_rows.map((r) => r.postId).filter(Boolean) as string[])];
  const slugMap = new Map<string, string>();
  if (postIds.length) {
    const prows = await db
      .select({ id: post.id, slug: community.slug })
      .from(post)
      .innerJoin(community, eq(post.communityId, community.id))
      .where(inArray(post.id, postIds));
    for (const p of prows) slugMap.set(p.id, p.slug);
  }

  const items = page_rows.map((r) => ({
    ...r,
    url: buildUrl({ ...r, postSlug: r.postId ? slugMap.get(r.postId) ?? null : null }),
  }));

  return c.json({ items, page, hasMore });
});

// 未読件数
app.get("/unread-count", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  // 未読数は 50 で頭打ちにする（UI は 9 超で「9+」表示なので不可視）。
  // LIMIT を噛ませることで、未読が大量に溜まったユーザーでも索引スキャンを定数に抑える。
  const row = await db.get<{ n: number }>(
    sql`SELECT count(*) AS n FROM (SELECT 1 FROM notification WHERE user_id = ${me.id} AND is_read = 0 LIMIT 50)`,
  );
  return c.json({ count: Number(row?.n ?? 0) });
});

// 既読化（ids 指定なしで全既読）
const readSchema = z.object({ ids: z.array(z.string()).optional() });
app.post("/read", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const parsed = readSchema.safeParse(await c.req.json().catch(() => ({})));
  const ids = parsed.success ? parsed.data.ids : undefined;
  if (ids && ids.length) {
    await db
      .update(notification)
      .set({ isRead: true })
      .where(and(eq(notification.userId, me.id), inArray(notification.id, ids)));
  } else {
    // 一括既読。ただし message 型は除外する: DM は会話を開いたときだけ既読にし、
    // 通知ベルを覗いただけで未読が消えないようにする（DM の未読状態と整合）。
    await db
      .update(notification)
      .set({ isRead: true })
      .where(
        and(
          eq(notification.userId, me.id),
          eq(notification.isRead, false),
          ne(notification.type, "message"),
        ),
      );
  }
  return c.json({ ok: true });
});

export default app;
