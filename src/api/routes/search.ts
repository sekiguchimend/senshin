import { Hono } from "hono";
import { eq, and, or, like, desc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { post, user as userTable, community } from "../../db/schema";
import { searchQuerySchema } from "../../lib/validation";
import { ftsMatch } from "../../lib/utils";

// /api/search
const app = new Hono<AppEnv>();

// サジェスト: コミュニティ / ユーザー / 投稿の少数ヒットを返す（オートコンプリート用）。
// FTS5(trigram) を使い、LIKE '%q%' の全表走査を避ける。3 文字未満は短い前方一致でフォールバック。
app.get("/suggest", async (c) => {
  const db = c.get("db");
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 1) return c.json({ communities: [], users: [], posts: [] });
  const m = ftsMatch(q);

  let communities: any[];
  let users: any[];
  let posts: any[];

  if (m) {
    [communities, users, posts] = await Promise.all([
      db.all(sql`SELECT c.slug AS slug, c.title AS title, c.member_count AS memberCount
                 FROM community_fts f JOIN community c ON c.rowid = f.rowid
                 WHERE community_fts MATCH ${m} ORDER BY c.member_count DESC LIMIT 4`),
      db.all(sql`SELECT u.username AS username, u.name AS name, u.image AS image
                 FROM user_fts f JOIN "user" u ON u.rowid = f.rowid
                 WHERE user_fts MATCH ${m} LIMIT 4`),
      db.all(sql`SELECT p.id AS id, p.title AS title, c.slug AS communitySlug
                 FROM post_fts f JOIN post p ON p.rowid = f.rowid
                 JOIN community c ON c.id = p.community_id
                 WHERE post_fts MATCH ${m} AND p.is_deleted = 0 ORDER BY rank LIMIT 5`),
    ]);
  } else {
    // 1〜2 文字: 前方一致でフォールバック（短いクエリのみ）
    const pat = `${q.replace(/[%_]/g, "")}%`;
    [communities, users, posts] = await Promise.all([
      db.select({ slug: community.slug, title: community.title, memberCount: community.memberCount })
        .from(community).where(or(like(community.title, pat), like(community.slug, pat)))
        .orderBy(desc(community.memberCount)).limit(4),
      db.select({ username: userTable.username, name: userTable.name, image: userTable.image })
        .from(userTable).where(or(like(userTable.username, pat), like(userTable.name, pat))).limit(4),
      db.select({ id: post.id, title: post.title, communitySlug: community.slug })
        .from(post).innerJoin(community, eq(post.communityId, community.id))
        .where(and(eq(post.isDeleted, false), like(post.title, pat)))
        .orderBy(desc(post.score)).limit(5),
    ]);
  }

  return c.json({ communities, users, posts });
});

// タイトル・本文の全文検索（FTS5 / trigram）
app.get("/", async (c) => {
  const db = c.get("db");
  const parsed = searchQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "クエリが不正です" }, 400);
  const { q, page, limit } = parsed.data;
  const offset = (page - 1) * limit;
  const m = ftsMatch(q);

  let posts: any[];
  if (m) {
    posts = await db.all(sql`
      SELECT p.id AS id, p.title AS title, p.body AS body, p.score AS score,
             p.comment_count AS commentCount, p.created_at AS createdAt,
             u.username AS authorName, c.slug AS communitySlug
      FROM post_fts f
      JOIN post p ON p.rowid = f.rowid
      JOIN "user" u ON u.id = p.author_id
      JOIN community c ON c.id = p.community_id
      WHERE post_fts MATCH ${m} AND p.is_deleted = 0
      ORDER BY rank
      LIMIT ${limit} OFFSET ${offset}`);
  } else {
    const pat = `${q.replace(/[%_]/g, "")}%`;
    posts = await db
      .select({
        id: post.id, title: post.title, body: post.body, score: post.score,
        commentCount: post.commentCount, createdAt: post.createdAt,
        authorName: userTable.username, communitySlug: community.slug,
      })
      .from(post)
      .innerJoin(userTable, eq(post.authorId, userTable.id))
      .innerJoin(community, eq(post.communityId, community.id))
      .where(and(eq(post.isDeleted, false), like(post.title, pat)))
      .orderBy(desc(post.score))
      .limit(limit)
      .offset(offset);
  }

  return c.json({ posts, page, hasMore: posts.length === limit });
});

export default app;
