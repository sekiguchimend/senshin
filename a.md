# Reddit風掲示板 — Tech Stack

## 1. Frontend
- **Astro** — SSR、SEO、公開ページ
- **Preact** — 投票・コメントなどのインタラクティブUI

## 2. Backend
- **Cloudflare Workers** — アプリケーション実行環境
- **Hono** — REST API、ルーティング、ミドルウェア

## 3. Database & Storage
- **Cloudflare D1** — SQLiteベースのリレーショナルDB。ユーザー、コミュニティ、投稿、コメント、投票、通報などを保存
- **Drizzle ORM** — 型安全なDBアクセス、スキーマ管理、マイグレーション
- **Cloudflare R2** — 投稿画像、アバター、添付ファイル
- **Cloudflare KV** — キャッシュ、設定値など

## 4. Authentication & Validation
- **Better Auth** — 認証、セッション管理
- **Zod** — リクエスト・入力データのバリデーション

## 5. Cloudflare Platform
- **Cloudflare DNS** — DNS管理
- **Cloudflare WAF** — 不正リクエスト対策
- **Cloudflare Turnstile** — Bot対策、スパム登録防止
- **Cloudflare Cache** — 公開コンテンツ、静的アセットのキャッシュ
- **Cloudflare Queues** — 通知、非同期処理、集計
- **Cloudflare Durable Objects** — リアルタイム機能、競合する状態の調整

## 6. Testing & CI/CD
- **Vitest** — ユニットテスト、APIテスト
- **Playwright** — E2Eテスト
- **GitHub Actions** — CI、テスト、デプロイ自動化
- **Wrangler** — Cloudflare Workersの開発・デプロイ

## 7. Security Requirements
- サーバー側での認証・認可チェック
- SQLパラメータバインドの徹底
- XSS対策、Markdownサニタイズ
- CSRF対策、Cookieの安全な設定
- レート制限、スパム対策
- 投票の二重登録防止
- アップロードファイルの検証
- 依存パッケージの監査
- セキュリティテストのCIへの組み込み

## 8. Cost Strategy
- 初期はCloudflareの無料枠を優先
- D1をメインDBとして使用
- 画像・添付ファイルはR2に保存
- KV、Queues、Durable Objectsは必要になった段階で導入
- アクセス増加に応じて有料プランへ移行

## Architecture

Users
→ Cloudflare DNS / WAF / Cache / Turnstile
→ Astro SSR / Hono API (Cloudflare Workers)
→ D1 / R2 / KV
→ Queues / Durable Objects (必要に応じて)

**Framework policy:** Next.jsは採用しない。
