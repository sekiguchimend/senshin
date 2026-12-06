/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

// Cloudflare バインディング（wrangler.toml と対応）
// Cloudflare ネイティブ Rate Limiting バインディング
interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface CloudflareEnv {
  DB: D1Database;
  R2: R2Bucket;
  KV: KVNamespace;
  ASSETS: Fetcher;
  // Rate Limiting（未設定環境では undefined。呼び出し側は fail-open）
  RL_PAGE?: RateLimiter;
  RL_API?: RateLimiter;
  RL_EXPENSIVE?: RateLimiter;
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
  // Web Push (VAPID)
  VAPID_PUBLIC_KEY: string; // base64url 非圧縮公開鍵(65B)
  VAPID_PRIVATE_KEY: string; // base64url 秘密鍵 d(32B)。本番は wrangler secret
  VAPID_SUBJECT: string; // mailto:...
  PUBLIC_VAPID_PUBLIC_KEY: string; // クライアント用（= VAPID_PUBLIC_KEY）
  // OAuth（任意。設定時のみ有効化）
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

type Runtime = import("@astrojs/cloudflare").Runtime<CloudflareEnv>;

declare namespace App {
  interface Locals extends Runtime {
    // 認証ミドルウェアがセットする現在ユーザー（未ログインなら null）
    user: import("./db/schema").User | null;
    session: { id: string; userId: string } | null;
  }
}
