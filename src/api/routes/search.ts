import { Hono } from "hono";
import { eq, and, or, like, desc } from "drizzle-orm";
import type { AppEnv } from "../types";
import { post, user as userTable, community } from "../../db/schema";
import { searchQuerySchema } from "../../lib/validation";

// /api/search
const app = new Hono<AppEnv>();

// タイトル・本文の部分一致検索
app.get("/", async (c) => {
  const db = c.get("db");
  const parsed = searchQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "クエリが不正です" }, 400);
  const { q, page, limit } = parsed.data;
  const offset = (page - 1) * limit;
  const pattern = `%${q.replace(/[%_]/g, "")}%`;

  const posts = await db
    .select({
      id: post.id,
      title: post.title,
      body: post.body,
      score: post.score,
      commentCount: post.commentCount,
      createdAt: post.createdAt,
      authorName: userTable.username,
      communitySlug: community.slug,
    })
    .from(post)
    .innerJoin(userTable, eq(post.authorId, userTable.id))
    .innerJoin(community, eq(post.communityId, community.id))
    .where(
      and(
        eq(post.isDeleted, false),
        or(like(post.title, pattern), like(post.body, pattern)),
      ),
    )
    .orderBy(desc(post.score))
    .limit(limit)
    .offset(offset);

  return c.json({ posts, page, hasMore: posts.length === limit });
});

export default app;
