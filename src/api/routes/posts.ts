import { Hono } from "hono";
import { eq, and, desc, inArray } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { isModerator } from "../permissions";
import { post, community, user as userTable, vote } from "../../db/schema";
import {
  createPostSchema,
  updatePostSchema,
  feedQuerySchema,
} from "../../lib/validation";
import { genId, hotScore } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import commentsRouter from "./comments";

const app = new Hono<AppEnv>();

// 投稿フィード（全体 or グループ別、sort: hot/new/top、ページネーション）
app.get("/", async (c) => {
  const db = c.get("db");
  const parsed = feedQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "クエリが不正です" }, 400);
  const { sort, community: communitySlug, page, limit } = parsed.data;
  const offset = (page - 1) * limit;

  // グループ絞り込み
  let communityId: string | null = null;
  if (communitySlug) {
    const cm = await db
      .select({ id: community.id })
      .from(community)
      .where(eq(community.slug, communitySlug))
      .limit(1);
    if (!cm.length) return c.json({ posts: [], page, hasMore: false });
    communityId = cm[0].id;
  }

  const where = communityId
    ? and(eq(post.isDeleted, false), eq(post.communityId, communityId))
    : eq(post.isDeleted, false);

  // new / top はDBでソート。hot はスコアと時刻からアプリ側で算出。
  let rows;
  if (sort === "new") {
    rows = await queryPosts(db, where, desc(post.createdAt), limit, offset);
  } else if (sort === "top") {
    rows = await queryPosts(db, where, desc(post.score), limit, offset);
  } else {
    // hot: 多めに取得して hotScore で並び替え
    const candidates = await queryPosts(db, where, desc(post.createdAt), 200, 0);
    candidates.sort(
      (a, b) => hotScore(b.score, b.createdAt) - hotScore(a.score, a.createdAt),
    );
    rows = candidates.slice(offset, offset + limit);
  }

  const withVotes = await attachUserVotes(c, db, rows);
  return c.json({ posts: withVotes, page, hasMore: rows.length === limit });
});

// 投稿作成
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;

  const rl = await rateLimit(c.env.KV, `post:${u.id}`, 10, 60);
  if (!rl.ok) return c.json({ error: "投稿が多すぎます。少し待ってください" }, 429);

  const body = await c.req.json().catch(() => ({}));
  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です", details: parsed.error.flatten() }, 400);
  }
  const d = parsed.data;

  const cm = await db
    .select({ id: community.id })
    .from(community)
    .where(eq(community.slug, d.communitySlug))
    .limit(1);
  if (!cm.length) return c.json({ error: "グループが見つかりません" }, 404);

  const id = genId("post");
  await db.insert(post).values({
    id,
    communityId: cm[0].id,
    authorId: u.id,
    type: d.type,
    title: d.title,
    body: d.body ?? null,
    url: d.url ?? null,
    imageKey: d.imageKey ?? null,
    score: 1, // 作者の自動アップ投票相当
    commentCount: 0,
  });
  // 作者の自動アップ投票を記録（二重投票防止のため vote 行も作る）
  await db.insert(vote).values({
    id: genId("vote"),
    userId: u.id,
    targetType: "post",
    targetId: id,
    value: 1,
  });

  const created = await loadPost(db, id);
  return c.json({ post: created }, 201);
});

// 投稿詳細
app.get("/:id", async (c) => {
  const db = c.get("db");
  const id = c.req.param("id");
  const p = await loadPost(db, id);
  if (!p || p.isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  const [withVote] = await attachUserVotes(c, db, [p]);
  return c.json({ post: withVote });
});

// 投稿編集（作者のみ）
app.patch("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(post).where(eq(post.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  if (rows[0].authorId !== u.id) return c.json({ error: "編集権限がありません" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const parsed = updatePostSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  await db
    .update(post)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(post.id, id));
  const updated = await loadPost(db, id);
  return c.json({ post: updated });
});

// 投稿削除（作者 or モデレーター）。論理削除。
app.delete("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(post).where(eq(post.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);

  const p = rows[0];
  const allowed = p.authorId === u.id || (await isModerator(db, p.communityId, u.id));
  if (!allowed) return c.json({ error: "削除権限がありません" }, 403);

  await db.update(post).set({ isDeleted: true }).where(eq(post.id, id));
  return c.json({ ok: true });
});

// コメントサブルーターをマウント（/:id/comments）
app.route("/:id/comments", commentsRouter);

// ───────────── ヘルパー ─────────────

async function queryPosts(db: AppEnv["Variables"]["db"], where: any, order: any, limit: number, offset: number) {
  return db
    .select({
      id: post.id,
      communityId: post.communityId,
      authorId: post.authorId,
      type: post.type,
      title: post.title,
      body: post.body,
      url: post.url,
      imageKey: post.imageKey,
      score: post.score,
      commentCount: post.commentCount,
      isDeleted: post.isDeleted,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      authorName: userTable.username,
      communitySlug: community.slug,
      communityTitle: community.title,
    })
    .from(post)
    .innerJoin(userTable, eq(post.authorId, userTable.id))
    .innerJoin(community, eq(post.communityId, community.id))
    .where(where)
    .orderBy(order)
    .limit(limit)
    .offset(offset);
}

async function loadPost(db: AppEnv["Variables"]["db"], id: string) {
  const rows = await queryPosts(db, eq(post.id, id), desc(post.createdAt), 1, 0);
  return rows[0] ?? null;
}

// 現在ユーザーの投票状態を各投稿に付与する
async function attachUserVotes(
  c: any,
  db: AppEnv["Variables"]["db"],
  posts: any[],
) {
  const u = c.get("user");
  if (!u || posts.length === 0) {
    return posts.map((p) => ({ ...p, userVote: 0 }));
  }
  const ids = posts.map((p) => p.id);
  const votes = await db
    .select({ targetId: vote.targetId, value: vote.value })
    .from(vote)
    .where(
      and(
        eq(vote.userId, u.id),
        eq(vote.targetType, "post"),
        inArray(vote.targetId, ids),
      ),
    );
  const map = new Map(votes.map((v) => [v.targetId, v.value]));
  return posts.map((p) => ({ ...p, userVote: map.get(p.id) ?? 0 }));
}

export default app;
