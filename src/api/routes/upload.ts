import { Hono } from "hono";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { genId } from "../../lib/utils";
import { rateLimit } from "../../lib/ratelimit";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "../../lib/upload";

// /api/upload : 画像を R2 に保存しキーを返す
const app = new Hono<AppEnv>();

const MAX_BYTES = MAX_UPLOAD_BYTES; // 共有定義（= 5MB）

// 先頭バイト（マジックナンバー）から実際の画像形式を判定する。
// クライアント申告の file.type は信用しない（HTML/SVG を image と偽装した保存型XSSを防ぐ）。
function sniffImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a)
    return { mime: "image/png", ext: "png" };
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { mime: "image/gif", ext: "gif" };
  // WEBP: "RIFF"????"WEBP"
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return { mime: "image/webp", ext: "webp" };
  return null;
}

app.post("/", requireAuth, async (c) => {
  const u = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `upload:${u.id}`, 20, 60);
  if (!rl.ok) return c.json({ error: "アップロードが多すぎます" }, 429);

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: "マルチパートフォームが必要です" }, 400);
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "file フィールドが必要です" }, 400);

  // サイズは実バイト長で検証
  if (file.size > MAX_BYTES) {
    return c.json({ error: `ファイルサイズは${MAX_UPLOAD_MB}MBまでです` }, 400);
  }

  const buf = await file.arrayBuffer();
  // 実バイトから形式を判定（申告MIMEは無視）
  const sniffed = sniffImageType(new Uint8Array(buf.slice(0, 16)));
  if (!sniffed) {
    return c.json({ error: "対応していない画像形式です（JPEG/PNG/GIF/WebP のみ）" }, 400);
  }

  const key = `uploads/${u.id}/${genId()}.${sniffed.ext}`;
  await c.env.R2.put(key, buf, {
    httpMetadata: { contentType: sniffed.mime },
  });

  const publicUrl = c.env.PUBLIC_R2_PUBLIC_URL
    ? `${c.env.PUBLIC_R2_PUBLIC_URL}/${key}`
    : `/api/media/${key}`;

  return c.json({ key, url: publicUrl }, 201);
});

export default app;
