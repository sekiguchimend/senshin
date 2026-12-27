import { Hono } from "hono";
import type { AppEnv } from "./types";
import { injectClients, resolveSession } from "./middleware";
import communities from "./routes/communities";
import posts from "./routes/posts";
import commentActions from "./routes/comment-actions";
import votes from "./routes/votes";
import upload from "./routes/upload";
import reports from "./routes/reports";
import users from "./routes/users";
import search from "./routes/search";
import messages from "./routes/messages";
import stories from "./routes/stories";
import savedRoutes from "./routes/saved";
import push from "./routes/push";
import notifications from "./routes/notifications";
import chat from "./routes/chat";
import drafts from "./routes/drafts";
import modmail from "./routes/modmail";
import wiki from "./routes/wiki";
import { bodyLimit } from "hono/body-limit";
import { rateLimit, edgeLimit } from "../lib/ratelimit";

// すべての API は /api 配下。Astro の catch-all エンドポイントから呼ばれる。
const app = new Hono<AppEnv>().basePath("/api");

// リクエストボディ上限（巨大ペイロードによる DoS / zod のメモリ枯渇緩和。
// 画像アップロードは最大5MBのため余裕をもって6MB）。
app.use("*", bodyLimit({ maxSize: 6 * 1024 * 1024, onError: (c) => c.json({ error: "リクエストが大きすぎます" }, 413) }));

// IP単位の全体レート制限（/api 全体）。乱打・DoS・コスト悪用を抑止。
// ネイティブ制限(対応環境のみ)＋KV制限(確実)の二段。画像配信(/api/media)はエッジ
// キャッシュ(immutable)で守られるためKV制限から除外し、画像ロード毎のKV書込みを避ける。
const TOO_MANY = { error: "リクエストが多すぎます。しばらくお待ちください" } as const;
app.use("*", async (c, next) => {
  const ip = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown";
  const env = c.env as any;
  const p = c.req.path;
  const isMedia = p.startsWith("/api/media");
  // ネイティブ（未対応環境では即 true＝無害）
  if (!(await edgeLimit(env.RL_API, `api:${ip}`))) return c.json(TOO_MANY, 429);
  // KV（確実な全体上限）。media はエッジキャッシュ任せで除外。
  if (!isMedia && env.KV) {
    const expensive = p.startsWith("/api/search") || p.startsWith("/api/upload");
    if (!(await edgeLimit(env.RL_EXPENSIVE, `apiexp:${ip}`))) return c.json(TOO_MANY, 429);
    const rl = expensive
      ? await rateLimit(env.KV, `apiexp:${ip}`, 40, 60)
      : await rateLimit(env.KV, `apiip:${ip}`, 300, 60);
    if (!rl.ok) return c.json(TOO_MANY, 429);
  }
  await next();
});

// 共通ミドルウェア
app.use("*", injectClients);
app.use("*", resolveSession);
// 全APIレスポンスにセキュリティヘッダを付与（JSON前提。実行/埋め込みコンテキストを禁止）
app.use("*", async (c, next) => {
  await next();
  c.header("x-content-type-options", "nosniff");
  // /api/media/* は独自のCSP（sandbox）を設定するため上書きしない
  if (!c.req.path.startsWith("/api/media/")) {
    c.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
    c.header("x-frame-options", "DENY");
  }
});

// CSRF 多層防御: 状態変更リクエストは Origin がアプリ自身と一致することを要求。
// SameSite=Lax に加えた belt-and-suspenders。Origin が無い場合（一部の同一オリジン）は
// SameSite Cookie 側で守られるため通す。クロスサイト攻撃者の Origin は一致しないため弾かれる。
app.use("*", async (c, next) => {
  const method = c.req.method;
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("origin");
    if (origin) {
      const expected = c.env.PUBLIC_APP_URL;
      try {
        if (!expected || new URL(origin).origin !== new URL(expected).origin) {
          return c.json({ error: "リクエスト元が不正です" }, 403);
        }
      } catch {
        return c.json({ error: "リクエスト元が不正です" }, 403);
      }
    }
  }
  return next();
});

// ───────── Better Auth（/api/auth/*）─────────
// 機微な認証POSTは IP 単位でレート制限（ブルートフォース/メール爆撃対策）。
// Better Auth 既定のレート制限はメモリベースで Workers のアイソレート間で共有されないため、
// KV ベースの自前リミッタを前段に置く。
const AUTH_LIMITS: Record<string, { limit: number; windowSec: number }> = {
  "sign-in/email": { limit: 10, windowSec: 60 },
  "sign-up/email": { limit: 5, windowSec: 60 },
  "request-password-reset": { limit: 5, windowSec: 3600 },
  "send-verification-email": { limit: 5, windowSec: 3600 },
  "two-factor/verify-totp": { limit: 10, windowSec: 60 },
};
// Turnstile（ボット対策）。TURNSTILE_SECRET_KEY 未設定なら無効（検証スキップ）。
// トークンはクライアントが x-turnstile-token ヘッダで送る（本文は Better Auth 用に触らない）。
const TURNSTILE_PROTECTED = new Set(["sign-in/email", "sign-up/email"]);
async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (ip) form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const data = (await res.json()) as { success?: boolean };
    return !!data.success;
  } catch {
    return false;
  }
}

app.use("/auth/*", async (c, next) => {
  if (c.req.method === "POST") {
    const sub = c.req.path.split("/api/auth/")[1] ?? "";
    const ip = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown";
    // Turnstile 検証（キー設定時のみ）。ログイン/登録のボット/総当たりを抑止。
    const tsSecret = (c.env as any).TURNSTILE_SECRET_KEY as string | undefined;
    if (tsSecret && TURNSTILE_PROTECTED.has(sub)) {
      const token = c.req.header("x-turnstile-token") ?? "";
      if (!(await verifyTurnstile(tsSecret, token, ip))) {
        return c.json({ error: "ボット検証に失敗しました。ページを再読み込みしてお試しください" }, 403);
      }
    }
    const rule = AUTH_LIMITS[sub];
    if (rule) {
      const rl = await rateLimit(c.env.KV, `auth:${sub}:${ip}`, rule.limit, rule.windowSec);
      if (!rl.ok) return c.json({ error: "リクエストが多すぎます。しばらく待ってください" }, 429);
    }
  }
  await next();
});
app.on(["GET", "POST"], "/auth/*", (c) => {
  return c.get("auth").handler(c.req.raw);
});

// 現在のユーザー
app.get("/me", (c) => {
  const user = c.get("user");
  if (!user) return c.json({ user: null }, 200);
  return c.json({
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      image: user.image,
      bio: user.bio,
    },
  });
});

// ヘルスチェック
app.get("/health", (c) => c.json({ ok: true }));

// ───────── アプリルート ─────────
app.route("/communities", communities);
app.route("/posts", posts);
app.route("/comments", commentActions);
app.route("/vote", votes);
app.route("/upload", upload);
app.route("/reports", reports);
app.route("/users", users);
app.route("/search", search);
app.route("/messages", messages);
app.route("/stories", stories);
app.route("/saved", savedRoutes);
app.route("/push", push);
app.route("/notifications", notifications);
app.route("/chat", chat);
app.route("/drafts", drafts);
app.route("/modmail", modmail);
app.route("/wiki", wiki);

// ───────── R2 メディア配信（公開URL未設定時のフォールバック）─────────
app.get("/media/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const obj = await c.env.R2.get(key);
  if (!obj) return c.json({ error: "not found" }, 404);
  const headers = new Headers();
  // 保存された content-type が画像の許可リストに無ければ octet-stream にフォールバック
  // （不正なコンテンツを image と偽装して inline 実行されるのを防ぐ）
  const SAFE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
  const ct = obj.httpMetadata?.contentType ?? "";
  headers.set("content-type", SAFE_IMAGE_TYPES.has(ct) ? ct : "application/octet-stream");
  // ブラウザの MIME スニッフィング無効化＋スクリプト実行コンテキストで開かせない
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-disposition", "inline");
  headers.set("content-security-policy", "default-src 'none'; sandbox");
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  const buf = await obj.arrayBuffer();
  return new Response(buf, { headers });
});

// 404
app.notFound((c) => c.json({ error: "Not Found" }, 404));

// エラーハンドラ
app.onError((err, c) => {
  console.error("API error:", err);
  return c.json({ error: "サーバーエラー" }, 500);
});

export default app;
