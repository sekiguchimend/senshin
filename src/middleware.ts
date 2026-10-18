import { defineMiddleware } from "astro:middleware";
import { eq } from "drizzle-orm";
import { createAuth } from "./lib/auth";
import { createDb } from "./db";
import { user as userTable } from "./db/schema";

// SSR ページ用。Cookie からセッションを解決し locals.user を埋める。
// /api/* は Hono 側で別途セッション解決するためスキップ。
export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.user = null;
  context.locals.session = null;

  if (context.url.pathname.startsWith("/api/")) {
    return next();
  }

  const env = (context.locals as any).runtime?.env as CloudflareEnv | undefined;
  if (env?.DB) {
    try {
      const auth = createAuth(env);
      const result = await auth.api.getSession({ headers: context.request.headers });
      if (result?.session) {
        const db = createDb(env.DB);
        const rows = await db
          .select()
          .from(userTable)
          .where(eq(userTable.id, result.user.id))
          .limit(1);
        context.locals.user = rows[0] ?? null;
        context.locals.session = { id: result.session.id, userId: result.user.id };
      }
    } catch {
      // 未ログイン扱い
    }
  }

  return next();
});
