import { Hono } from "hono";
import { eq, and, or, inArray, sql, count } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { comment, post, community, communityMember, user as userTable, vote, block } from "../../db/schema";
import { createCommentSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import { recordAffinity } from "../../lib/feed-signals";
import { notify, notifyMentions } from "../../lib/notify";
import { isBanned } from "../permissions";

// 投稿配下: /api/posts/:id/comments
const app = new Hono<AppEnv>();

// コメント一覧（ツリー構築して返す）
app.get("/", async (c) => {
  const db = c.get("db");
  const postId = c.req.param("id") as string;

  const u = c.get("user");

  // 親投稿チェックとコメント取得は独立なので並列（D1 の往復を直列化しない）。
  const [pd, rows] = await Promise.all([
    db
      .select({ isDeleted: post.isDeleted, communityId: post.communityId, authorId: post.authorId, visibility: community.visibility })
      .from(post)
      .innerJoin(community, eq(post.communityId, community.id))
      .where(eq(post.id, postId))
      .limit(1),
    db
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
        authorImage: userTable.image,
      })
      .from(comment)
      .innerJoin(userTable, eq(comment.authorId, userTable.id))
      .where(eq(comment.postId, postId)),
  ]);
  if (!pd.length || pd[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);

  // 非公開グループの投稿のコメントは、メンバー / 作者本人のみ取得可
  if (pd[0].visibility === "private") {
    let allowed = !!u && u.id === pd[0].authorId;
    if (!allowed && u) {
      const mem = await db
        .select({ id: communityMember.id })
        .from(communityMember)
        .where(and(eq(communityMember.communityId, pd[0].communityId), eq(communityMember.userId, u.id)))
        .limit(1);
      allowed = mem.length > 0;
    }
    if (!allowed) return c.json({ error: "投稿が見つかりません" }, 404);
  }

  const ids = rows.map((r) => r.id);

  // ブロック関係 / 自分の投票 / アップダウン集計 は互いに独立なので並列実行。
  const [brows, votes, agg] = await Promise.all([
    u
      ? db
          .select({ blocker: block.blockerId, blocked: block.blockedId })
          .from(block)
          .where(or(eq(block.blockerId, u.id), eq(block.blockedId, u.id)))
      : Promise.resolve([] as { blocker: string; blocked: string }[]),
    u && ids.length
      ? db
          .select({ targetId: vote.targetId, value: vote.value })
          .from(vote)
          .where(and(eq(vote.userId, u.id), eq(vote.targetType, "comment"), inArray(vote.targetId, ids)))
      : Promise.resolve([] as { targetId: string; value: number }[]),
    ids.length
      ? db
          .select({ targetId: vote.targetId, value: vote.value, n: count() })
          .from(vote)
          .where(and(eq(vote.targetType, "comment"), inArray(vote.targetId, ids)))
          .groupBy(vote.targetId, vote.value)
      : Promise.resolve([] as { targetId: string; value: number; n: number }[]),
  ]);

  // ブロック中ユーザーのコメントは本文を伏せる（ツリー構造は保持）
  const blockedSet = new Set(brows.map((b) => (b.blocker === u!.id ? b.blocked : b.blocker)));
  const voteMap = new Map(votes.map((v) => [v.targetId, v.value]));
  // アップ/ダウン票数（人気順=Wilson・物議=controversy 用）。vote テーブルが真実の源。
  const upMap = new Map<string, number>();
  const downMap = new Map<string, number>();
  for (const a of agg) {
    if (a.value === 1) upMap.set(a.targetId, a.n);
    else if (a.value === -1) downMap.set(a.targetId, a.n);
  }

  // ツリー構築
  type Node = (typeof rows)[number] & { userVote: number; up: number; down: number; replies: Node[] };
  const nodeMap = new Map<string, Node>();
  const roots: Node[] = [];
  for (const r of rows) {
    const hidden = blockedSet.has(r.authorId);
    nodeMap.set(r.id, {
      ...r,
      body: hidden ? "[ブロック中のユーザーの投稿]" : r.body,
      authorName: hidden ? "ブロック中" : r.authorName,
      authorImage: hidden ? null : r.authorImage,
      userVote: voteMap.get(r.id) ?? 0,
      up: upMap.get(r.id) ?? 0,
      down: downMap.get(r.id) ?? 0,
      replies: [],
    });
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
    .select({
      id: post.id,
      isDeleted: post.isDeleted,
      isLocked: post.isLocked,
      authorId: post.authorId,
      communityId: post.communityId,
      title: post.title,
      slug: community.slug,
    })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(eq(post.id, postId))
    .limit(1);
  if (!p.length || p[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  if (p[0].isLocked) return c.json({ error: "この投稿はロックされています" }, 403);
  if (await isBanned(db, p[0].communityId, u.id)) {
    return c.json({ error: "このグループではコメントできません（BAN）" }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const parsed = createCommentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です" }, 400);
  }

  // 親コメントの存在チェック
  let parentAuthorId: string | null = null;
  if (parsed.data.parentId) {
    const parent = await db
      .select({ id: comment.id, postId: comment.postId, authorId: comment.authorId })
      .from(comment)
      .where(eq(comment.id, parsed.data.parentId))
      .limit(1);
    if (!parent.length || parent[0].postId !== postId) {
      return c.json({ error: "親コメントが不正です" }, 400);
    }
    parentAuthorId = parent[0].authorId;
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

  // 興味の親和性を更新（コメント=強い関心シグナル）。best-effort。
  if (p[0].communityId) await recordAffinity(db, u.id, p[0].communityId, "comment");

  // ───────── 通知 ─────────
  const excerpt = parsed.data.body.slice(0, 140);
  const url = `/g/${p[0].slug}/${postId}#comment-${id}`;
  // 返信通知: 親コメントがあれば親作者へ、無ければ投稿者へ
  const primaryRecipient = parentAuthorId ?? p[0].authorId;
  if (parentAuthorId) {
    await notify(c, {
      recipientId: parentAuthorId,
      actorId: u.id,
      type: "comment_reply",
      prefKey: "notifyReplies",
      targetType: "comment",
      targetId: id,
      postId,
      excerpt,
      push: { title: `@${u.username} さんが返信しました`, body: excerpt, url, tag: `reply-${id}` },
    });
  } else {
    await notify(c, {
      recipientId: p[0].authorId,
      actorId: u.id,
      type: "post_reply",
      prefKey: "notifyReplies",
      targetType: "comment",
      targetId: id,
      postId,
      excerpt,
      push: {
        title: `@${u.username} さんが「${p[0].title}」にコメントしました`,
        body: excerpt,
        url,
        tag: `reply-${id}`,
      },
    });
  }
  // メンション通知（返信相手と二重にならないよう除外）
  await notifyMentions(c, {
    body: parsed.data.body,
    actorId: u.id,
    actorName: u.username,
    postId,
    targetType: "comment",
    targetId: id,
    excerpt,
    url,
    excludeUserIds: [primaryRecipient],
  });

  const created = await db.select().from(comment).where(eq(comment.id, id)).limit(1);
  return c.json({ comment: { ...created[0], authorName: u.username, authorImage: (u as any).image ?? null, replies: [], userVote: 1, up: 1, down: 0 } }, 201);
});

export default app;
