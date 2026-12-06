import { Hono } from "hono";
import { eq, asc, desc, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { user as userTable, storyItem } from "../../db/schema";
import { genId, ownsUploadKey } from "../../lib/utils";

// /api/stories : ハイライト（固定投稿・ストーリー）の作成/削除/取得
const app = new Hono<AppEnv>();

function mediaUrl(env: AppEnv["Bindings"], key: string | null): string | null {
  if (!key) return null;
  return env.PUBLIC_R2_PUBLIC_URL
    ? `${env.PUBLIC_R2_PUBLIC_URL}/${key}`
    : `/api/media/${key}`;
}

const createSchema = z.object({
  imageKey: z.string().max(300).optional().nullable(),
  caption: z.string().max(500).optional().nullable(),
});

// 作成
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const parsed = createSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const imageKey = parsed.data.imageKey?.trim() || null;
  const caption = parsed.data.caption?.trim() || null;
  if (!imageKey && !caption) return c.json({ error: "画像かテキストが必要です" }, 400);
  // 画像キーは自分がアップロードしたものに限定
  if (imageKey && !ownsUploadKey(imageKey, me.id)) return c.json({ error: "画像が不正です" }, 400);

  // 上限: 1人20件
  const countRows = await db
    .select({ n: sql<number>`count(*)` })
    .from(storyItem)
    .where(eq(storyItem.userId, me.id));
  if (Number(countRows[0]?.n ?? 0) >= 20) {
    return c.json({ error: "固定投稿は最大20件までです" }, 400);
  }

  const posRows = await db
    .select({ p: sql<number>`coalesce(max(${storyItem.position}), 0)` })
    .from(storyItem)
    .where(eq(storyItem.userId, me.id));
  const position = Number(posRows[0]?.p ?? 0) + 1;

  const id = genId("story");
  const now = new Date();
  await db.insert(storyItem).values({ id, userId: me.id, imageKey, caption, position, createdAt: now });

  return c.json(
    { id, imageKey, caption, imageUrl: mediaUrl(c.env, imageKey), position, createdAt: now },
    201,
  );
});

// 削除（本人のみ）
app.delete("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db
    .select({ userId: storyItem.userId })
    .from(storyItem)
    .where(eq(storyItem.id, id))
    .limit(1);
  if (!rows.length) return c.json({ error: "見つかりません" }, 404);
  if (rows[0].userId !== me.id) return c.json({ error: "権限がありません" }, 403);
  await db.delete(storyItem).where(eq(storyItem.id, id));
  return c.json({ ok: true });
});

// ユーザーの固定投稿一覧
app.get("/:username", async (c) => {
  const db = c.get("db");
  const userRows = await db
    .select({ id: userTable.id, username: userTable.username, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(eq(userTable.username, c.req.param("username")))
    .limit(1);
  if (!userRows.length) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const u = userRows[0];

  const items = await db
    .select({
      id: storyItem.id,
      imageKey: storyItem.imageKey,
      caption: storyItem.caption,
      createdAt: storyItem.createdAt,
    })
    .from(storyItem)
    .where(eq(storyItem.userId, u.id))
    .orderBy(asc(storyItem.position), desc(storyItem.createdAt))
    .limit(20);

  return c.json({
    user: { username: u.username, name: u.name, image: u.image },
    items: items.map((it) => ({ ...it, imageUrl: mediaUrl(c.env, it.imageKey) })),
  });
});

export default app;
