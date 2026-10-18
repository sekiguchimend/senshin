import { Hono } from "hono";
import { eq, and, inArray, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { comment, post, user as userTable, vote } from "../../db/schema";
import { createCommentSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";

// 投稿配下: /api/posts/:id/comments
const app = new Hono<AppEnv>();

// コメント一覧（ツリー構築して返す）
app.get("/", async (c) => {
  const db = c.get("db");
  const postId = c.req.param("id") as string;

  const rows = await db
    .select({
      id: comment.id,
      postId: comment.postId,
      authorId: comment.authorId,
      parentId: comment.parentId,
      body: comment.body,
      score: comment.score,
      isDeleted: comment.isDeleted,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      authorName: userTable.username,
    })
    .from(comment)
    .innerJoin(userTable, eq(comment.authorId, userTable.id))
    .where(eq(comment.postId, postId));

  // 現在ユーザーの投票を付与
  const u = c.get("user");
  let voteMap = new Map<string, number>();
  if (u && rows.length) {
    const votes = await db
      .select({ targetId: vote.targetId, value: vote.value })
      .from(vote)
      .where(
        and(
          eq(vote.userId, u.id),
          eq(vote.targetType, "comment"),
          inArray(
            vote.targetId,
            rows.map((r) => r.id),
          ),
        ),
      );
    voteMap = new Map(votes.map((v) => [v.targetId, v.value]));
  }

  // ツリー構築
  type Node = (typeof rows)[number] & { userVote: number; replies: Node[] };
  const nodeMap = new Map<string, Node>();
  const roots: Node[] = [];
  for (const r of rows) {
    nodeMap.set(r.id, { ...r, userVote: voteMap.get(r.id) ?? 0, replies: [] });
  }
  for (const node of nodeMap.values()) {
    if (node.parentId && nodeMap.has(node.parentId)) {
      nodeMap.get(node.parentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  // 各階層をスコア順に
  const sortTree = (nodes: Node[]) => {
    nodes.sort((a, b) => b.score - a.score);
    nodes.forEach((n) => sortTree(n.replies));
  };
  sortTree(roots);

  return c.json({ comments: roots, total: rows.length });
});

// コメント作成
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const postId = c.req.param("id") as string;

  const rl = await rateLimit(c.env.KV, `comment:${u.id}`, 20, 60);
  if (!rl.ok) return c.json({ error: "コメントが多すぎます" }, 429);

  const p = await db
    .select({ id: post.id, isDeleted: post.isDeleted })
    .from(post)
    .where(eq(post.id, postId))
    .limit(1);
  if (!p.length || p[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);

  const body = await c.req.json().catch(() => ({}));
  const parsed = createCommentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です", details: parsed.error.flatten() }, 400);
  }

  // 親コメントの存在チェック
  if (parsed.data.parentId) {
    const parent = await db
      .select({ id: comment.id, postId: comment.postId })
      .from(comment)
      .where(eq(comment.id, parsed.data.parentId))
      .limit(1);
    if (!parent.length || parent[0].postId !== postId) {
      return c.json({ error: "親コメントが不正です" }, 400);
    }
  }

  const id = genId("cmt");
  await db.insert(comment).values({
    id,
    postId,
    authorId: u.id,
    parentId: parsed.data.parentId ?? null,
    body: parsed.data.body,
    score: 1,
  });
  // 作者の自動アップ投票
  await db.insert(vote).values({
    id: genId("vote"),
    userId: u.id,
    targetType: "comment",
    targetId: id,
    value: 1,
  });
  // 投稿のコメント数を加算
  await db
    .update(post)
    .set({ commentCount: sql`${post.commentCount} + 1` })
    .where(eq(post.id, postId));

  const created = await db.select().from(comment).where(eq(comment.id, id)).limit(1);
  return c.json({ comment: { ...created[0], authorName: u.username, replies: [], userVote: 1 } }, 201);
});

export default app;
