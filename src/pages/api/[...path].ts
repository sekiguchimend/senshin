import type { APIRoute } from "astro";
import app from "../../api";

export const prerender = false;

// すべての /api/* リクエストを Hono アプリに委譲する。
// Cloudflare バインディング(env)は locals.runtime.env から渡す。
const handler: APIRoute = ({ request, locals }) => {
  const env = (locals as any).runtime.env as CloudflareEnv;
  const ctx = (locals as any).runtime.ctx;
  return app.fetch(request, env, ctx);
};

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const PUT = handler;
export const DELETE = handler;
export const OPTIONS = handler;
