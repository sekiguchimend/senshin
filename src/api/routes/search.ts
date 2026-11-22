import { Hono } from "hono";
import { eq, and, or, like, desc } from "drizzle-orm";
import type { AppEnv } from "../types";
import { post, user as userTable, community } from "../../db/schema";
import { searchQuerySchema } from "../../lib/validation";

// /api/search
const app = new Hono<AppEnv>();

// サジェスト: コミュニティ / ユーザー / 投稿の少数ヒットを返す（オートコンプリート用）
app.get("/suggest", async (c) => {
  const db = c.get("db");
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 1) return c.json({ communities: [], users: [], posts: [] });
  const pattern = `%${q.replace(/[%_]/g, "")}%`;

  const communities = await db
    .select({ slug: community.slug, title: community.title, memberCount: community.memberCount })
    .from(community)
    .where(or(like(community.title, pattern), like(community.slug, pattern)))
    .orderBy(desc(community.memberCount))
    .limit(4);

  const users = await db
    .select({ username: userTable.username, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(or(like(userTable.username, pattern), like(userTable.name, pattern)))
    .limit(4);

  const posts = await db
    .select({ id: post.id, title: post.title, communitySlug: community.slug })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(and(eq(post.isDeleted, false), like(post.title, pattern)))
    .orderBy(desc(post.score))
    .limit(5);

  return c.json({ communities, users, posts });
});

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
