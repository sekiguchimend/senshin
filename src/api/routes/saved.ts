import { Hono } from "hono";
import { eq, and, desc } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { saved } from "../../db/schema";
import { genId } from "../../lib/utils";

// /api/saved : 投稿/コメントの保存（ブックマーク）トグル
const app = new Hono<AppEnv>();
app.use("*", requireAuth);

// 保存のオン/オフを切り替え
app.post("/:targetType/:targetId", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const targetType = c.req.param("targetType");
  const targetId = c.req.param("targetId");
  if (targetType !== "post" && targetType !== "comment") {
    return c.json({ error: "対象が不正です" }, 400);
  }

  const existing = await db
    .select({ id: saved.id })
    .from(saved)
    .where(and(eq(saved.userId, me.id), eq(saved.targetType, targetType), eq(saved.targetId, targetId)))
    .limit(1);

  if (existing.length) {
    await db.delete(saved).where(eq(saved.id, existing[0].id));
    return c.json({ saved: false });
  }
  await db.insert(saved).values({ id: genId("save"), userId: me.id, targetType, targetId });
  return c.json({ saved: true });
});

// 保存した投稿ID一覧（任意: 保存ページ用）
app.get("/", async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rows = await db
    .select({ targetType: saved.targetType, targetId: saved.targetId, createdAt: saved.createdAt })
    .from(saved)
    .where(eq(saved.userId, me.id))
    .orderBy(desc(saved.createdAt))
    .limit(100);
  return c.json({ items: rows });
});

export default app;
