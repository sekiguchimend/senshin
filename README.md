# senshin — Reddit風掲示板

Astro + Preact / Hono / Cloudflare Workers / D1 + Drizzle / Better Auth で構築した掲示板。
機能の一覧と進捗は [FEATURES.md](./FEATURES.md) を参照。

## 技術スタック
- **フロント**: Astro (SSR) + Preact アイランド
- **API**: Hono（`src/pages/api/[...path].ts` から単一 Worker にマウント）
- **DB**: Cloudflare D1 + Drizzle ORM / **ストレージ**: R2 / **キャッシュ・レート制限**: KV
- **認証**: Better Auth（email + password、Cookie セッション）
- **バリデーション**: Zod

## ディレクトリ
```
src/
  api/            Hono アプリ本体とルート（communities / posts / comments / votes / upload / reports / users / search）
  components/     Preact アイランド（VoteButtons, CommentSection, PostForm, AuthForm, ...）
  db/             Drizzle スキーマとクライアント
  lib/            auth / validation(zod) / utils(markdown sanitize, hot) / ratelimit / queries
  pages/          Astro の SSR ページ
  middleware.ts   SSR 用セッション解決
migrations/       Drizzle 生成の D1 マイグレーション
```

## セットアップ（環境変数は後で設定）

### 1. 依存インストール
```bash
npm install
```

### 2. Cloudflare リソース作成し ID を wrangler.toml に記入
```bash
npx wrangler d1 create senshin-db          # → database_id を wrangler.toml へ
npx wrangler kv namespace create KV        # → id を wrangler.toml の [[kv_namespaces]] KV へ
npx wrangler kv namespace create SESSION   # → id を SESSION バインディングへ
npx wrangler r2 bucket create senshin-media
```
`wrangler.toml` の `REPLACE_WITH_...` を実際の ID に置き換える。

### 3. 環境変数 / シークレット
- ローカル: `.dev.vars.example` をコピーして `.dev.vars` を作り値を入れる
  - `BETTER_AUTH_SECRET`（32文字以上のランダム文字列 / `openssl rand -hex 32`）
  - `BETTER_AUTH_URL`（例: http://localhost:4321）
  - `TURNSTILE_SECRET_KEY`（Bot対策、未使用なら空）
- 本番: `npx wrangler secret put BETTER_AUTH_SECRET` などで登録
- 公開変数（`wrangler.toml` の `[vars]`）: `PUBLIC_APP_URL` / `PUBLIC_R2_PUBLIC_URL` / `PUBLIC_TURNSTILE_SITE_KEY`

### 4. マイグレーション適用
```bash
npm run db:generate          # スキーマ変更時に再生成
npm run db:migrate:local     # ローカル D1 に適用
npm run db:migrate:remote    # 本番 D1 に適用
```

### 5. 開発 / ビルド / デプロイ
```bash
npm run dev       # http://localhost:4321
npm run build
npm run deploy    # astro build && wrangler deploy
```

## 動作確認済み（ローカル smoke test）
登録 / ログイン / `/api/me` / サブレ作成・一覧・詳細 / 購読 / 投稿(text・link) / フィード(hot/new/top) /
コメント・ネスト返信 / 投票(トグル・切替・二重防止) / 検索(日本語・英字) / 通報・mod一覧 / プロフィール /
認証ガード(401) / Markdown サニタイズ(SSRで `<script>` 除去) を確認済み。

## 未設定・今後（環境変数が要るもの / テスト）
- Cloudflare Turnstile（サイトキー・シークレット設定後に有効化）
- Vitest / Playwright / GitHub Actions（FEATURES.md 第10章、後回し）
