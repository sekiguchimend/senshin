import { Hono } from "hono";
import { eq, and, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { vote, post, comment } from "../../db/schema";
import { voteSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";

// /api/vote
const app = new Hono<AppEnv>();

app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const body = await c.req.json().catch(() => ({}));
  const parsed = voteSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const { targetType, targetId, value } = parsed.data;

  // ターゲット存在チェック
  const targetTable = targetType === "post" ? post : comment;
  const exists = await db
    .select({ id: targetTable.id })
    .from(targetTable)
    .where(eq(targetTable.id, targetId))
    .limit(1);
  if (!exists.length) return c.json({ error: "対象が見つかりません" }, 404);

  // 既存の投票を取得（ユニーク制約により最大1件）
  const existing = await db
    .select()
    .from(vote)
    .where(
      and(
        eq(vote.userId, u.id),
        eq(vote.targetType, targetType),
        eq(vote.targetId, targetId),
      ),
    )
    .limit(1);

  const prev = existing[0]?.value ?? 0;
  let next = value;
  // 同じ値を再度押したら取り消し（トグル）
  if (prev === value && value !== 0) next = 0;

  const delta = next - prev; // スコアの増減
  if (delta === 0 && prev === next) {
    // 変化なし
    return c.json({ ok: true, value: prev, delta: 0 });
  }

  if (next === 0) {
    // 取り消し
    if (existing.length) {
      await db
        .delete(vote)
        .where(
          and(
            eq(vote.userId, u.id),
            eq(vote.targetType, targetType),
            eq(vote.targetId, targetId),
          ),
        );
    }
  } else if (existing.length) {
    // 切り替え（up <-> down）
    await db.update(vote).set({ value: next }).where(eq(vote.id, existing[0].id));
  } else {
    // 新規投票（二重投票はユニーク制約で防止）
    await db.insert(vote).values({
      id: genId("vote"),
      userId: u.id,
      targetType,
      targetId,
      value: next,
    });
  }

  // スコアを再集計（denormalized score を delta で更新）
  if (delta !== 0) {
    if (targetType === "post") {
      await db
        .update(post)
        .set({ score: sql`${post.score} + ${delta}` })
        .where(eq(post.id, targetId));
    } else {
      await db
        .update(comment)
        .set({ score: sql`${comment.score} + ${delta}` })
        .where(eq(comment.id, targetId));
    }
  }

  // 最新スコアを返す
  const fresh = await db
    .select({ score: targetTable.score })
    .from(targetTable)
    .where(eq(targetTable.id, targetId))
    .limit(1);

  return c.json({ ok: true, value: next, delta, score: fresh[0]?.score ?? 0 });
});

export default app;
