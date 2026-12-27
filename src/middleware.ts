import { defineMiddleware } from "astro:middleware";
import { eq } from "drizzle-orm";
import { createAuth } from "./lib/auth";
import { createDb } from "./db";
import { user as userTable } from "./db/schema";
import { edgeLimit, rateLimit } from "./lib/ratelimit";

// SSR ページ用。Cookie からセッションを解決し locals.user を埋める。
// /api/* は Hono 側で別途セッション解決するためスキップ。
// ページ応答に付与するセキュリティヘッダ。
// 既存の inline script / inline style を壊さないため script/style は 'unsafe-inline' を許可
// （XSSの主防御は出力サニタイズ側。ここはクリックジャッキング等への多層防御）。
function setSecurityHeaders(res: Response, isHttps: boolean) {
  const h = res.headers;
  if (!h.has("x-content-type-options")) h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  // HTTPS時のみHSTS（ダウングレード/SSLストリップ対策）。ローカルhttp開発は除外。
  if (isHttps) h.set("strict-transport-security", "max-age=31536000; includeSubDomains; preload");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("permissions-policy", "geolocation=(), microphone=(), camera=(), payment=()");
  h.set("cross-origin-opener-policy", "same-origin");
  if (!h.has("content-security-policy")) {
    h.set(
      "content-security-policy",
      [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "img-src 'self' data: https:",
        "media-src 'self' https:",
        "font-src 'self' https://fonts.gstatic.com data:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        // script-src: Astro のアイランド・ハイドレーションが nonce 無しのインラインscriptを
        // 出力するため 'unsafe-inline' を維持（nonce化するとハイドレーションが壊れる）。
        // XSS本来の対策は出力サニタイズ（js-xss）側で実施済み。ここは多層防御。
        // challenges.cloudflare.com は Turnstile（ボット対策）ウィジェット用。
        "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
        "frame-src https://challenges.cloudflare.com",
        "connect-src 'self'",
      ].join("; "),
    );
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.user = null;
  context.locals.session = null;

  if (context.url.pathname.startsWith("/api/")) {
    return next();
  }

  const env = (context.locals as any).runtime?.env as CloudflareEnv | undefined;

  // IP単位の全体レート制限（SSRページ）。DBセッション解決より前に弾き、無駄なD1クエリを避ける。
  // 検索・フィード断片は高コストなので厳しめの枠。
  const ip = context.request.headers.get("cf-connecting-ip") ?? "unknown";
  const path = context.url.pathname;
  const expensivePage = path === "/search" || path.startsWith("/partials/");
  // ネイティブ（未対応環境では即 true）＋ KV（確実）の二段。
  const nativeOk =
    (await edgeLimit(env?.RL_PAGE, `page:${ip}`)) &&
    (expensivePage ? await edgeLimit(env?.RL_EXPENSIVE, `exp:${ip}`) : true);
  // KV によるページ制限は「ネイティブ(RL_PAGE)が無い環境」でのみフォールバックとして使う。
  // ネイティブが有効なら毎ページの KV 書き込みは冗長で、無料枠の1日の書き込み上限を
  // 使い切って全ページが 500 になる原因になるため行わない。
  let kvOk = true;
  if (env?.KV && !env?.RL_PAGE) {
    const rl = expensivePage
      ? await rateLimit(env.KV, `pageexp:${ip}`, 40, 60)
      : await rateLimit(env.KV, `pageip:${ip}`, 240, 60);
    kvOk = rl.ok;
  }
  if (!nativeOk || !kvOk) {
    return new Response("リクエストが多すぎます。しばらくお待ちください。", {
      status: 429,
      headers: { "retry-after": "60", "content-type": "text/plain; charset=utf-8" },
    });
  }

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

  const res = await next();
  setSecurityHeaders(res, context.url.protocol === "https:");
  return res;
});
