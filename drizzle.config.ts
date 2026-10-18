/// <reference types="node" />
import { defineConfig } from "drizzle-kit";

// D1 (SQLite) 用。マイグレーションは migrations/ に生成し、
// wrangler d1 migrations apply で適用する。
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./migrations",
  dialect: "sqlite",
  driver: "d1-http",
  // d1-http ドライバを使う場合の認証情報（.env から）。
  // リモート適用しない場合は不要。ローカルは wrangler のローカル sqlite を使用。
  dbCredentials: {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    databaseId: process.env.CLOUDFLARE_DATABASE_ID ?? "",
    token: process.env.CLOUDFLARE_D1_TOKEN ?? "",
  },
});
