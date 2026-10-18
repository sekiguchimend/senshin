# Reddit風掲示板「senshin」— 全機能仕様書

a.md の技術スタック（Astro + Preact / Hono / Cloudflare D1+Drizzle / Better Auth + Zod）に基づく。
この文書は**掲示板として想定しうる機能を網羅的に**記載する。デザインは最小限で可。

## 凡例
- ✅ 実装・動作確認済み
- 🟡 部分実装 / 雛形のみ
- ⬜ 未実装（これから作る）
- 🔺 環境変数・外部設定が必要（後で）

優先度: **P0** = 掲示板コア / **P1** = Reddit的な主要機能 / **P2** = 拡張 / **P3** = 高度・運用

---

## 0. プロジェクト基盤
| | 機能 | 優先 |
|---|---|---|
| ✅ | Astro + Hono 単一 Worker 構成 | P0 |
| ✅ | Drizzle スキーマ / マイグレーション | P0 |
| ✅ | wrangler.toml（D1/R2/KV バインディング） | P0 |
| ✅ | 環境変数の雛形 | P0 |
| ✅ | Zod バリデーション共通化 | P0 |
| ✅ | Hono API を Astro catch-all にマウント | P0 |
| ✅ | 共通レイアウト / ナビ | P0 |
| ⬜ | API 共通エラー形式・エラーコード体系 | P1 |
| ⬜ | ページネーション共通ユーティリティ（cursor方式） | P1 |
| ⬜ | シード投入スクリプト（開発用ダミーデータ） | P2 |

## 1. 認証・アカウント
| | 機能 | 優先 |
|---|---|---|
| ✅ | メール+パスワード登録 | P0 |
| ✅ | ログイン / ログアウト | P0 |
| ✅ | セッション管理（Cookie） | P0 |
| ✅ | 現在ユーザー取得 `/api/me` | P0 |
| ✅ | 認証ガード（サーバー側認可） | P0 |
| ⬜ | メール認証（確認メール送信） | P1 🔺 |
| ⬜ | パスワードリセット（忘れた場合） | P1 🔺 |
| ⬜ | パスワード変更（ログイン中） | P1 |
| ⬜ | OAuth ログイン（Google / GitHub） | P2 🔺 |
| ⬜ | アカウント設定（メール・ユーザー名変更） | P1 |
| ⬜ | アカウント削除（退会） | P2 |
| ⬜ | アバター画像アップロード（R2） | P1 |
| ⬜ | プロフィール編集（表示名・bio・バナー） | P1 |
| ⬜ | ユーザー設定（テーマ・NSFW表示・言語） | P2 |
| ⬜ | Turnstile による登録Bot対策 | P1 🔺 |
| ⬜ | ログインセッション一覧・個別ログアウト | P3 |

## 2. サブレ（コミュニティ）
| | 機能 | 優先 |
|---|---|---|
| ✅ | サブレ作成（slug/title/description） | P0 |
| ✅ | サブレ一覧 | P0 |
| ✅ | サブレ詳細 + 投稿一覧 | P0 |
| ✅ | 購読 / 購読解除 | P0 |
| ✅ | メンバー / モデレーター概念 | P0 |
| ⬜ | サブレ設定編集（title/desc/アイコン/バナー） | P1 |
| ⬜ | サブレアイコン・バナー画像（R2） | P1 |
| ⬜ | サブレルール（箇条書き・通報理由に連動） | P1 |
| ⬜ | モデレーター追加・削除・権限 | P1 |
| ⬜ | 公開範囲（public / restricted / private） | P2 |
| ⬜ | 投稿フレア（post flair）定義・付与 | P2 |
| ⬜ | ユーザーフレア（サブレ内の肩書き） | P3 |
| ⬜ | サブレBAN（ユーザー単位） | P1 |
| ⬜ | スティッキー（固定投稿） | P1 |
| ⬜ | サブレWiki | P3 |
| ⬜ | サブレ検索・トレンド順 | P1 |
| ⬜ | サブレ作成制限（最低カルマ等） | P2 |

## 3. 投稿
| | 機能 | 優先 |
|---|---|---|
| ✅ | テキスト投稿 | P0 |
| ✅ | リンク投稿 | P0 |
| ✅ | 画像投稿（R2） | P0 |
| ✅ | フィード（全体/サブレ別） | P0 |
| ✅ | 投稿詳細 | P0 |
| ✅ | 投稿編集（作者） | P0 |
| ✅ | 投稿削除（作者/mod） | P0 |
| ✅ | ソート hot/new/top | P0 |
| ✅ | ページネーション | P0 |
| ✅ | Markdown サニタイズ | P0 |
| ⬜ | top の期間指定（日/週/月/年/全期間） | P1 |
| ⬜ | rising（急上昇）ソート | P2 |
| ⬜ | 保存 / ブックマーク | P1 |
| ⬜ | 非表示（hide） | P2 |
| ⬜ | クロスポスト / 共有リンク | P2 |
| ⬜ | NSFW / ネタバレ（spoiler）フラグ | P1 |
| ⬜ | コメントロック（投稿） | P1 |
| ⬜ | 投稿フレア付与 | P2 |
| ⬜ | 編集履歴 / 編集済み表示 | P2 |
| ⬜ | 動画投稿 | P3 🔺 |
| ⬜ | 投票（poll）投稿 | P2 |
| ⬜ | 複数画像（ギャラリー） | P3 |
| ⬜ | 下書き保存 | P3 |

## 4. コメント
| | 機能 | 優先 |
|---|---|---|
| ✅ | コメント投稿 | P0 |
| ✅ | ネスト返信（ツリー） | P0 |
| ✅ | 一覧（ツリー構築） | P0 |
| ✅ | 編集（作者） | P0 |
| ✅ | 削除（作者/mod） | P0 |
| ⬜ | ソート（best/top/new/controversial） | P1 |
| ⬜ | スレッド折りたたみ | P1 |
| ⬜ | 深いスレッドの「さらに表示」 | P2 |
| ⬜ | コメント保存 | P1 |
| ⬜ | コメントのパーマリンク | P2 |
| ⬜ | 編集済み表示 | P2 |

## 5. 投票・カルマ
| | 機能 | 優先 |
|---|---|---|
| ✅ | 投稿 up/down | P0 |
| ✅ | コメント up/down | P0 |
| ✅ | 二重投票防止 | P0 |
| ✅ | 投票取消/切替 | P0 |
| ✅ | スコア集計 | P0 |
| ⬜ | ユーザーカルマ（post/comment 合計） | P1 |
| ⬜ | カルマのプロフィール表示 | P1 |
| ⬜ | up/downした投稿の履歴 | P2 |

## 6. ユーザープロフィール
| | 機能 | 優先 |
|---|---|---|
| ✅ | 投稿・コメント一覧 | P0 |
| ⬜ | タブ（概要/投稿/コメント/保存/いいね） | P1 |
| ⬜ | カルマ・登録日・トロフィー表示 | P1 |
| ⬜ | アバター・バナー | P1 |
| ⬜ | ユーザーをフォロー | P2 |
| ⬜ | ユーザーをブロック | P2 |

## 7. 通報・モデレーション
| | 機能 | 優先 |
|---|---|---|
| ✅ | 投稿/コメント通報 | P0 |
| 🟡 | 通報一覧（mod API） | P0 |
| ⬜ | モデレーションキュー画面 | P1 |
| ⬜ | 投稿/コメントの削除（mod・理由付き） | P1 |
| ⬜ | 投稿の承認（approve） | P2 |
| ⬜ | ユーザーBAN/解除（サブレ単位） | P1 |
| ⬜ | モデレーションログ | P2 |
| ⬜ | 通報の解決/却下ステータス変更 | P1 |
| ⬜ | スパムフィルタ（簡易ヒューリスティック） | P2 |
| ⬜ | サイト管理者（admin）ロール | P2 |

## 8. 通知・メッセージ
| | 機能 | 優先 |
|---|---|---|
| ⬜ | 受信箱（inbox） | P1 |
| ⬜ | コメント/投稿への返信通知 | P1 |
| ⬜ | メンション通知（u/username） | P1 |
| ⬜ | 既読/未読管理・未読バッジ | P1 |
| ⬜ | ダイレクトメッセージ（DM） | P2 |
| ⬜ | モデレーターメール（modmail） | P3 |
| ⬜ | 通知のメール配信 | P3 🔺 |

## 9. フィード・発見
| | 機能 | 優先 |
|---|---|---|
| ✅ | ホームフィード（hot/new/top） | P0 |
| ⬜ | 購読サブレのパーソナライズフィード | P1 |
| ⬜ | Popular / All フィード | P1 |
| ⬜ | 投稿検索（タイトル/本文） | P0 ✅ |
| ⬜ | サブレ検索 | P1 |
| ⬜ | ユーザー検索 | P1 |
| ⬜ | コメント検索 | P2 |
| ⬜ | 検索フィルタ（サブレ/期間/並び） | P2 |
| ⬜ | トレンド/急上昇サブレ | P2 |
| ⬜ | カスタムフィード（multireddit） | P3 |

## 10. エディタ・UX
| | 機能 | 優先 |
|---|---|---|
| ⬜ | Markdown エディタ + プレビュー | P1 |
| ⬜ | 画像ドラッグ&ドロップ投稿 | P2 |
| ⬜ | ダークモード | P2 |
| ⬜ | 無限スクロール | P2 |
| ⬜ | 楽観的更新（投票は実装済） | P1 |
| ⬜ | キーボードショートカット | P3 |

## 11. セキュリティ・運用
| | 機能 | 優先 |
|---|---|---|
| ✅ | サーバー側認証・認可 | P0 |
| ✅ | SQL パラメータバインド（Drizzle） | P0 |
| ✅ | Markdown サニタイズ / XSS | P0 |
| ✅ | CSRF・Cookie 安全設定 | P0 |
| ✅ | レート制限（KV） | P0 |
| ✅ | 投票二重登録防止 | P0 |
| ✅ | アップロード検証（MIME/サイズ） | P0 |
| ⬜ | 依存監査（npm audit）CI | P2 |
| ⬜ | Turnstile 検証 | P1 🔺 |
| ⬜ | 監査ログ（重要操作） | P3 |

## 12. テスト・CI/CD（後回し）
| | 機能 | 優先 |
|---|---|---|
| ⬜ | Vitest ユニット/APIテスト | P2 |
| ⬜ | Playwright E2E | P2 |
| ⬜ | GitHub Actions CI | P2 |

---

## データモデル（追加予定を含む）
既存: `user, session, account, verification, community, community_member, post, comment, vote, report`

追加予定:
- `saved` — 保存（userId, targetType, targetId）
- `notification` — 通知（userId, type, actorId, targetType, targetId, read, createdAt）
- `message` — DM（senderId, recipientId, body, read, createdAt）
- `ban` — サブレBAN（communityId, userId, reason, until）
- `flair` — フレア定義（communityId, name, color）/ `post.flairId`
- `community_rule` — サブレルール（communityId, title, description, order）
- `mod_log` — モデレーションログ（communityId, modId, action, targetType, targetId, createdAt）
- `follow` — ユーザーフォロー（followerId, followingId）
- `block` — ユーザーブロック（blockerId, blockedId）
- user 追加列: `postKarma, commentKarma, bannerImage`
- post 追加列: `isNsfw, isSpoiler, isLocked, isPinned, flairId, editedAt`
- comment 追加列: `editedAt`

---

## API エンドポイント一覧（現状 + 追加予定）

### 実装済み
```
POST   /api/auth/sign-up/email          登録
POST   /api/auth/sign-in/email          ログイン
POST   /api/auth/sign-out               ログアウト
GET    /api/me                          現在ユーザー
GET    /api/communities                 サブレ一覧
POST   /api/communities                 サブレ作成
GET    /api/communities/:slug           サブレ詳細
POST   /api/communities/:slug/join      購読
POST   /api/communities/:slug/leave     購読解除
GET    /api/posts                       フィード
POST   /api/posts                       投稿作成
GET    /api/posts/:id                   投稿詳細
PATCH  /api/posts/:id                   投稿編集
DELETE /api/posts/:id                   投稿削除
GET    /api/posts/:id/comments          コメントツリー
POST   /api/posts/:id/comments          コメント投稿
PATCH  /api/comments/:id                コメント編集
DELETE /api/comments/:id                コメント削除
POST   /api/vote                        投票
POST   /api/upload                      画像アップロード
GET    /api/media/:key                  R2配信
POST   /api/reports                     通報
GET    /api/reports                     通報一覧(mod)
GET    /api/users/:username             プロフィール
GET    /api/search                      投稿検索
```

### 追加予定
```
PATCH  /api/me                          プロフィール/設定更新
POST   /api/me/avatar                   アバター更新
POST   /api/auth/forget-password        パスワードリセット要求  🔺
POST   /api/auth/reset-password         パスワード再設定        🔺
PATCH  /api/communities/:slug           サブレ設定編集
POST   /api/communities/:slug/mods      mod追加
DELETE /api/communities/:slug/mods/:uid mod削除
POST   /api/communities/:slug/ban       ユーザーBAN
GET    /api/communities/:slug/rules     ルール取得
POST   /api/communities/:slug/rules     ルール追加
GET    /api/communities/:slug/modqueue  モデキュー
POST   /api/posts/:id/save              保存/解除
POST   /api/posts/:id/lock              ロック
POST   /api/posts/:id/pin               固定
POST   /api/posts/:id/flags             NSFW/spoiler
GET    /api/comments/:id/save           コメント保存
POST   /api/notifications/read          既読化
GET    /api/notifications               通知一覧
GET    /api/inbox                       受信箱
POST   /api/messages                    DM送信
GET    /api/messages                    DM一覧
POST   /api/users/:username/follow      フォロー
POST   /api/users/:username/block       ブロック
GET    /api/search/communities          サブレ検索
GET    /api/search/users                ユーザー検索
GET    /api/feed/popular                人気フィード
GET    /api/feed/home                   購読フィード(要ログイン)
```

---

## 実装ロードマップ（この順で進める）
1. **カルマ** — ユーザーカルマ集計、プロフィール表示（投票と連動）
2. **保存/ブックマーク** — 投稿・コメントの保存とプロフィールの保存タブ
3. **投稿フラグ** — NSFW / spoiler / ロック / 固定（+ mod権限）
4. **コメントソート & 折りたたみ**
5. **通知・受信箱** — 返信通知、メンション、既読管理
6. **DM（ダイレクトメッセージ）**
7. **モデレーション強化** — modキュー、削除理由、BAN、modログ、通報ステータス
8. **サブレ設定** — 編集、アイコン/バナー、ルール、mod管理
9. **プロフィール編集・アバター・ユーザー設定**
10. **フォロー / ブロック**
11. **検索拡張** — サブレ/ユーザー検索、期間フィルタ、popular/homeフィード
12. **パスワードリセット / メール認証 / OAuth / Turnstile**（🔺 環境変数）
13. **エディタ強化（Markdownプレビュー）・ダークモード・無限スクロール**
14. **テスト（Vitest/Playwright）・CI**
