/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

// Cloudflare バインディング（wrangler.toml と対応）
interface CloudflareEnv {
  DB: D1Database;
  R2: R2Bucket;
  KV: KVNamespace;
  ASSETS: Fetcher;
  // vars / secrets
  PUBLIC_APP_URL: string;
  PUBLIC_R2_PUBLIC_URL: string;
  PUBLIC_TURNSTILE_SITE_KEY: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  TURNSTILE_SECRET_KEY: string;
  // メール送信（Resend）
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}

type Runtime = import("@astrojs/cloudflare").Runtime<CloudflareEnv>;

declare namespace App {
  interface Locals extends Runtime {
    // 認証ミドルウェアがセットする現在ユーザー（未ログインなら null）
    user: import("./db/schema").User | null;
    session: { id: string; userId: string } | null;
  }
}
