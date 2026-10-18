import { Hono } from "hono";
import { eq, and, desc } from "drizzle-orm";
import type { AppEnv } from "../types";
import { user as userTable, post, comment, community } from "../../db/schema";

// /api/users
const app = new Hono<AppEnv>();

// プロフィール（投稿・コメント一覧付き）
app.get("/:username", async (c) => {
  const db = c.get("db");
  const username = c.req.param("username");

  const rows = await db
    .select({
      id: userTable.id,
      username: userTable.username,
      name: userTable.name,
      bio: userTable.bio,
      image: userTable.image,
      createdAt: userTable.createdAt,
    })
    .from(userTable)
    .where(eq(userTable.username, username))
    .limit(1);
  if (!rows.length) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const u = rows[0];

  const posts = await db
    .select({
      id: post.id,
      title: post.title,
      score: post.score,
      commentCount: post.commentCount,
      createdAt: post.createdAt,
      communitySlug: community.slug,
    })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(and(eq(post.authorId, u.id), eq(post.isDeleted, false)))
    .orderBy(desc(post.createdAt))
    .limit(25);

  const comments = await db
    .select({
      id: comment.id,
      body: comment.body,
      score: comment.score,
      postId: comment.postId,
      createdAt: comment.createdAt,
    })
    .from(comment)
    .where(and(eq(comment.authorId, u.id), eq(comment.isDeleted, false)))
    .orderBy(desc(comment.createdAt))
    .limit(25);

  return c.json({ user: u, posts, comments });
});

export default app;
