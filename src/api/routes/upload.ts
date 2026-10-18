import { Hono } from "hono";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";

// /api/upload : 画像を R2 に保存しキーを返す
const app = new Hono<AppEnv>();

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024; // 5MB

app.post("/", requireAuth, async (c) => {
  const u = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `upload:${u.id}`, 20, 60);
  if (!rl.ok) return c.json({ error: "アップロードが多すぎます" }, 429);

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: "マルチパートフォームが必要です" }, 400);
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "file フィールドが必要です" }, 400);

  // アップロードファイル検証（MIME / サイズ）
  if (!ALLOWED_MIME.has(file.type)) {
    return c.json({ error: "対応していない画像形式です" }, 400);
  }
  if (file.size > MAX_BYTES) {
    return c.json({ error: "ファイルサイズは5MBまでです" }, 400);
  }

  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
  const key = `uploads/${u.id}/${genId()}.${ext}`;
  const buf = await file.arrayBuffer();

  await c.env.R2.put(key, buf, {
    httpMetadata: { contentType: file.type },
  });

  const publicUrl = c.env.PUBLIC_R2_PUBLIC_URL
    ? `${c.env.PUBLIC_R2_PUBLIC_URL}/${key}`
    : `/api/media/${encodeURIComponent(key)}`;

  return c.json({ key, url: publicUrl }, 201);
});

export default app;
