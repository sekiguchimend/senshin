// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import preact from "@astrojs/preact";
import icon from "astro-icon";

// Astro を Cloudflare Workers 上で SSR 実行する。
// API は src/pages/api/[...path].ts 経由で Hono にマウントする。
export default defineConfig({
  output: "server",
  adapter: cloudflare({
    platformProxy: {
      // `astro dev` 時にローカルの D1 / R2 / KV バインディングを有効化する
      enabled: true,
    },
  }),
  integrations: [icon(), preact()],
  vite: {
    ssr: {
      external: ["node:crypto", "node:buffer"],
    },
  },
});
