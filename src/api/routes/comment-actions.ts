import { Hono } from "hono";
import { eq, sql, desc } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { isModerator } from "../permissions";
import { comment, post, user as userTable, commentRevision } from "../../db/schema";
import { updateCommentSchema } from "../../lib/validation";
import { canViewPost } from "../../lib/queries";
import { genId } from "../../lib/utils";

// /api/comments/:id （編集・削除）
const app = new Hono<AppEnv>();

// コメント編集（作者のみ）
app.patch("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(comment).where(eq(comment.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "コメントが見つかりません" }, 404);
  if (rows[0].authorId !== u.id) return c.json({ error: "編集権限がありません" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const parsed = updateCommentSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  // 旧版を履歴に保存
  await db.insert(commentRevision).values({ id: genId("crev"), commentId: id, body: rows[0].body });
  await db
    .update(comment)
    .set({ body: parsed.data.body, updatedAt: new Date(), editedAt: new Date() })
    .where(eq(comment.id, id));
  const updated = await db.select().from(comment).where(eq(comment.id, id)).limit(1);
  return c.json({ comment: updated[0] });
});

// コメントの編集履歴
app.get("/:id/revisions", async (c) => {
  const db = c.get("db");
  const commentId = c.req.param("id");
  // 親投稿が非公開グループのものなら、メンバー/作者以外に履歴を漏らさない
  const parent = await db
    .select({ postId: comment.postId })
    .from(comment)
    .where(eq(comment.id, commentId))
    .limit(1);
  if (!parent.length || !(await canViewPost(db, parent[0].postId, c.get("user")?.id ?? null))) {
    return c.json({ error: "コメントが見つかりません" }, 404);
  }
  const rows = await db
    .select({ id: commentRevision.id, body: commentRevision.body, editedAt: commentRevision.editedAt })
    .from(commentRevision)
    .where(eq(commentRevision.commentId, commentId))
    .orderBy(desc(commentRevision.editedAt));
  return c.json({ revisions: rows });
});

// コメント削除（作者 or モデレーター）。論理削除。
app.delete("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(comment).where(eq(comment.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "コメントが見つかりません" }, 404);

  const cm = rows[0];
  // モデレーター判定には投稿のグループが必要
  let allowed = cm.authorId === u.id;
  if (!allowed) {
    const p = await db
      .select({ communityId: post.communityId })
      .from(post)
      .where(eq(post.id, cm.postId))
      .limit(1);
    if (p.length) allowed = await isModerator(db, p[0].communityId, u.id);
  }
  if (!allowed) return c.json({ error: "削除権限がありません" }, 403);

  // 本文を伏せる論理削除（返信ツリーは保持）
  await db
    .update(comment)
    .set({ isDeleted: true, body: "[削除されました]" })
    .where(eq(comment.id, id));
  await db
    .update(post)
    .set({ commentCount: sql`max(${post.commentCount} - 1, 0)` })
    .where(eq(post.id, cm.postId));
  // 作者カルマから、このコメントが他者投票で得た分を戻す（初期の自己アップ投票分 1 は除く）
  const karmaDelta = cm.score - 1;
  if (karmaDelta !== 0) {
    await db
      .update(userTable)
      .set({ commentKarma: sql`${userTable.commentKarma} - ${karmaDelta}` })
      .where(eq(userTable.id, cm.authorId));
  }
  return c.json({ ok: true });
});

export default app;
