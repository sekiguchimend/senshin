import { createMiddleware } from "hono/factory";
import { eq } from "drizzle-orm";
import type { AppEnv } from "./types";
import { createDb } from "../db";
import { user as userTable } from "../db/schema";
import { createAuth } from "../lib/auth";

// DB / Auth クライアントをコンテキストに注入する
export const injectClients = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDb(c.env.DB));
  c.set("auth", createAuth(c.env));
  await next();
});

// セッションを解決し、現在ユーザーを注入する（未ログインなら null）
export const resolveSession = createMiddleware<AppEnv>(async (c, next) => {
  const auth = c.get("auth");
  let currentUser = null;
  let sessionId: string | null = null;
  try {
    const result = await auth.api.getSession({ headers: c.req.raw.headers });
    if (result?.session) {
      sessionId = result.session.id;
      // better-auth の user をアプリの完全な user 行に解決
      const db = c.get("db");
      const rows = await db
        .select()
        .from(userTable)
        .where(eq(userTable.id, result.user.id))
        .limit(1);
      currentUser = rows[0] ?? null;
    }
  } catch {
    // セッション解決失敗は未ログイン扱い
  }
  c.set("user", currentUser);
  c.set("sessionId", sessionId);
  await next();
});

// 認証必須ガード
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("user")) {
    return c.json({ error: "認証が必要です" }, 401);
  }
  await next();
});
