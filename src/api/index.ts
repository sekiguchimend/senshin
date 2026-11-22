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

// すべての API は /api 配下。Astro の catch-all エンドポイントから呼ばれる。
const app = new Hono<AppEnv>().basePath("/api");

// 共通ミドルウェア
app.use("*", injectClients);
app.use("*", resolveSession);

// ───────── Better Auth（/api/auth/*）─────────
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

// ───────── R2 メディア配信（公開URL未設定時のフォールバック）─────────
app.get("/media/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const obj = await c.env.R2.get(key);
  if (!obj) return c.json({ error: "not found" }, 404);
  const headers = new Headers();
  // obj.writeHttpMetadata は miniflare(ローカル)で失敗するため content-type を直接セット
  if (obj.httpMetadata?.contentType) headers.set("content-type", obj.httpMetadata.contentType);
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
