# 設計書: 通知（Web Push）/ カルマ / ユーザー設定 / グループルール

作成日: 2026-11-28
対象: senshin（Astro SSR + Preact / Hono on Cloudflare Workers / D1 + Drizzle / Better Auth）

既存コードの規約に合わせる:
- API は Hono、`src/api/routes/*.ts`、`requireAuth` ガード、Zod 検証（`src/lib/validation.ts`）。
- ID は `genId("prefix")`。score/count は denormalize して `sql\`x + delta\`` で増減。
- SSR ページは `Astro.locals.user` と `src/lib/queries.ts` の `dbFromLocals` を使う。
- 通知/カルマ/設定/ルールの **スキーマは既に `src/db/schema.ts` に存在**（`notification`, `communityRule`, `user.postKarma/commentKarma/theme/showNsfw` 等）。本設計で足りない列・テーブル（`push_subscription`、通知プリファレンス列）だけ追加し `npm run db:generate` で1本のマイグレーションに集約する。

---

## 1. 通知機能（本物の Web Push。DB更新だけでは終わらせない）

### 1.1 全体像
2層構成:
1. **アプリ内通知** = `notification` テーブルに行を insert（受信箱・ベルの未読バッジ）。
2. **プッシュ通知** = ブラウザの Push API / Service Worker で OS 通知を出す（Web Push protocol: VAPID + RFC8291 aes128gcm 暗号化）。

通知を生むイベントで共通ヘルパー `notify()` を呼び、(1) 行を insert し、(2) ユーザーの購読端末全てに Web Push を送る。Push 送信は `c.executionCtx.waitUntil()` でレスポンスをブロックしない。

### 1.2 スキーマ追加（schema.ts）
```ts
// プッシュ購読端末（1ユーザー複数端末）
push_subscription(
  id, userId→user.id(cascade),
  endpoint text unique, p256dh text, auth text,
  userAgent text?, createdAt
)
// 通知プリファレンス（user に列追加 / すべて既定 true）
user.notifyReplies   boolean default true   // コメント/返信
user.notifyFollows   boolean default true   // フォロー
user.notifyMentions  boolean default true   // @メンション
user.notifyMessages  boolean default true   // DM
```
`notification` 既存列を使用（type: comment_reply/post_reply/mention/mod/system/follow、actorId, targetType, targetId, postId, excerpt, isRead）。

### 1.3 Web Push 実装（新規 `src/lib/webpush.ts`、依存追加なし・WebCrypto のみ）
- **VAPID (RFC8292)**: P-256 鍵ペアを事前生成。各送信で ES256 JWT（aud=endpoint origin, exp=+12h, sub=mailto）を ECDSA 署名。`Authorization: vapid t=<jwt>, k=<base64url 公開鍵>`。
- **本文暗号化 (RFC8291 aes128gcm)**: サーバ側 ECDH 一時鍵を生成 → 購読の p256dh と ECDH → HKDF で IKM 導出 → CEK/nonce 導出 → AES-128-GCM。本文は `salt(16)|rs(4)|idlen(1)|as_public(65)|ciphertext`。ヘッダ `Content-Encoding: aes128gcm`, `TTL: 2419200`。
- WebCrypto の `ECDH/ECDSA/HKDF/AES-GCM` は Workers で利用可。410/404 が返った購読は失効として削除。
- ペイロード JSON: `{title, body, url, tag, icon}`。

鍵生成は開発用スクリプト `scripts/gen-vapid.mjs`（WebCrypto でP-256生成 → base64url 出力）を同梱。

### 1.4 環境変数（env.d.ts / wrangler.toml / .dev.vars.example）
```
VAPID_PUBLIC_KEY        (secret相当 / base64url 65B)    ← 署名の k
VAPID_PRIVATE_KEY       (secret / base64url 32B d)       ← 署名鍵
VAPID_SUBJECT           (var  / "mailto:admin@example")
PUBLIC_VAPID_PUBLIC_KEY (var  / クライアントが applicationServerKey に使う＝VAPID_PUBLIC_KEY と同値)
```
本番は `wrangler secret put VAPID_PRIVATE_KEY`。未設定時は Push 送信をスキップ（アプリ内通知は動く）＝段階導入可。

### 1.5 Service Worker（新規 `public/sw.js`）
- `push` イベント: payload を `showNotification(title,{body,data:{url},icon,tag,badge})`。
- `notificationclick`: 既存タブがあれば focus、無ければ `clients.openWindow(url)`。

### 1.6 クライアント登録（新規 `src/lib/push-client.ts` + 設定画面トグル）
- `navigator.serviceWorker.register('/sw.js')`。
- 購読: `Notification.requestPermission()` → `registration.pushManager.subscribe({userVisibleOnly:true, applicationServerKey: PUBLIC_VAPID_PUBLIC_KEY})` → `/api/push/subscribe` に POST。
- 解除: `subscription.unsubscribe()` + `/api/push/unsubscribe`。
- 公開鍵はページから `window.__VAPID__` 等で受け渡し（Base.astro が `import.meta.env`/locals 経由で埋め込み）。

### 1.7 API（新規 `src/api/routes/push.ts`、`/api/push`）
```
POST /api/push/subscribe    {endpoint,keys:{p256dh,auth}}  → upsert（requireAuth）
POST /api/push/unsubscribe  {endpoint}                       → delete
```
通知読み取り（新規 `src/api/routes/notifications.ts`、`/api/notifications`）
```
GET  /api/notifications?cursor=      → 一覧（actor名/アバター・遷移先URLを付与、ページング）
GET  /api/notifications/unread-count → {count}
POST /api/notifications/read         → {ids?:[]}（指定なしで全既読）
```

### 1.8 通知を発火するフック
| イベント | 発火箇所 | type | 受信者 |
|---|---|---|---|
| コメントが自分の投稿に付く | `routes/comments.ts` POST | post_reply | 投稿者 |
| 自分のコメントに返信 | 同上（parentId時） | comment_reply | 親コメント作者 |
| 本文に @username | comments.ts / posts.ts | mention | メンションされた人 |
| フォローされた | `routes/users.ts` follow | follow | フォローされた人 |
| DM受信 | `routes/messages.ts` 送信 | （message）| 受信者 |

共通ルール: **自分自身へは通知しない**／**ブロック関係なら送らない**／該当プリファレンスが false なら Push はスキップ（アプリ内行は残す方針も可、初期実装は行もスキップで統一）。

### 1.9 フロント表示
- ヘッダーにベル `NotificationsNav.tsx`（`MessagesNav.tsx` を手本に、`/api/notifications/unread-count` を30sポーリング＋focus時更新、ドロップダウンに最新一覧）。
- 全画面ページ `/notifications`（`src/pages/notifications.astro`）。
- 設定画面にプッシュ許可トグル＋種別トグル。

---

## 2. カルマ

### 2.1 ルール
- `/api/vote` で score を delta 更新する時、**対象の作者**の `postKarma`（投稿）/`commentKarma`（コメント）も同じ delta で増減。
- **自己投票はカルマに算入しない**（voter === author ならスキップ）。投稿/コメント作成時の自動アップ投票は `vote` 直挿入で `/vote` を通らないため元から算入されない（score初期値1はそのまま、カルマは0開始）。
- 既存データは0開始（バックフィルは任意。必要なら集計スクリプトを後日）。

### 2.2 変更
- `routes/votes.ts`: 対象取得時に `authorId` も select。delta 確定後、`voter !== authorId` の時だけ author のカルマを `sql\`+delta\`` 更新。
- 表示: `ProfileHeader.astro` の stats に「カルマ」を追加（`postKarma + commentKarma` の合計、必要なら内訳）。プロフィールページ（`u/[username].astro`）が既に取得している user 行から渡す。

---

## 3. ユーザー設定

### 3.1 画面 `/settings`（`src/pages/settings.astro` + `src/components/SettingsForm.tsx`）
- 表示テーマ: light / dark / system（`user.theme`）。
- NSFW表示: on/off（`user.showNsfw`）。
- 通知設定: プッシュ許可（ブラウザ購読トグル）＋ returns/follows/mentions/messages の種別トグル（1.2 の列）。

### 3.2 API `PATCH /api/users/me/settings`（users.ts に追加）
Zod `updateSettingsSchema`（theme enum, showNsfw bool, notify* bool すべて optional）。

### 3.3 ダークモード（実際に反映）
- CSS はセマンティック変数（`--bg/--surface/--text/--border/...`）で統一済み。`public/styles.css` に `:root[data-theme="dark"]{ ... }` を追加し変数を上書きするだけで全体がダーク化。
- `Base.astro`: `<html data-theme={user.theme}>` を SSR 出力。`system` の時は `<head>` の小さなインラインスクリプトで `matchMedia('(prefers-color-scheme: dark)')` を見て `data-theme` を light/dark に確定（FOUC 回避のため head 先頭で実行）。
- 設定変更時はクライアントで即 `document.documentElement.dataset.theme` を更新。
- UserMenu に「設定」導線を追加。

---

## 4. グループルール

### 4.1 スキーマ
既存 `community_rule(id, communityId, title, description, order)` を使用。

### 4.2 API（communities.ts に追加、モデレーターのみ変更可）
```
GET    /api/communities/:slug/rules                一覧（order昇順・公開）
POST   /api/communities/:slug/rules      {title,description?}   追加(mod)
PATCH  /api/communities/:slug/rules/:rid {title?,description?,order?}  編集(mod)
DELETE /api/communities/:slug/rules/:rid                         削除(mod)
```
Zod `createRuleSchema`/`updateRuleSchema`（title 1..100, description ..500）。権限は `isModerator`。

### 4.3 フロント
- 表示: グループページ右サイド（`g/[slug].astro` の `board-side`）に `CommunityRules.astro`（番号付きリスト、各ルール title＋折りたたみ description）。
- 管理: `CommunityEdit.tsx`（モデレーターの編集UI）に「ルール」セクションを追加（追加/編集/削除/並べ替え）。
- 連動（任意）: 通報モーダルの理由候補にそのグループのルールを出す（`CommentSection`/通報フロー）。初期は表示＋管理まで、連動は次段でも可。

---

## 影響ファイル一覧
新規:
- `src/lib/webpush.ts`, `src/lib/notify.ts`, `src/lib/push-client.ts`
- `src/api/routes/push.ts`, `src/api/routes/notifications.ts`
- `src/components/NotificationsNav.tsx`, `src/components/SettingsForm.tsx`
- `src/components/home/CommunityRules.astro`
- `src/pages/notifications.astro`, `src/pages/settings.astro`
- `public/sw.js`, `scripts/gen-vapid.mjs`
- `docs/...`（本書）

変更:
- `src/db/schema.ts`（push_subscription, notify* 列）→ `migrations/000X_*.sql`
- `src/lib/validation.ts`（settings/rule スキーマ）
- `src/api/index.ts`（push, notifications ルート登録）
- `src/api/routes/votes.ts`（カルマ）、`comments.ts`/`posts.ts`/`users.ts`/`messages.ts`（notify フック）、`communities.ts`（rules）
- `src/components/home/SiteHeader.astro`（ベル）、`UserMenu.astro`（設定導線）、`ProfileHeader.astro`（カルマ）、`CommunityEdit.tsx`（ルール管理）
- `src/layouts/Base.astro`（テーマ + VAPID公開鍵埋め込み + SW登録）
- `public/styles.css`（ダークテーマ変数、ベル/通知/設定/ルールのスタイル）
- `src/env.d.ts`, `wrangler.toml`, `.dev.vars.example`（VAPID）

## 運用メモ（デプロイ前に必要）
1. `node scripts/gen-vapid.mjs` で鍵生成。
2. `.dev.vars` に `VAPID_PRIVATE_KEY` / `wrangler.toml [vars]` に `VAPID_PUBLIC_KEY`,`PUBLIC_VAPID_PUBLIC_KEY`,`VAPID_SUBJECT`。本番は `wrangler secret put VAPID_PRIVATE_KEY`。
3. `npm run db:generate && npm run db:migrate:local`（本番は :remote）。
4. HTTPS 必須（localhost は可）。iOS はホーム画面追加（PWA）時のみ Web Push 可。
</content>
</invoke>
