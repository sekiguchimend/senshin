import { sqliteTable, text, integer, index, unique } from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";

// =====================================================================
// Better Auth のコアテーブル
// (better-auth の drizzle アダプタが期待するスキーマに準拠)
// =====================================================================

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  // --- アプリ独自フィールド ---
  username: text("username").notNull().unique(),
  bio: text("bio"),
  bannerImage: text("banner_image"),
  // カルマ（投票と連動して集計）
  postKarma: integer("post_karma").notNull().default(0),
  commentKarma: integer("comment_karma").notNull().default(0),
  // フォロー関係のカウント（follow テーブルと連動して集計）
  followerCount: integer("follower_count").notNull().default(0),
  followingCount: integer("following_count").notNull().default(0),
  // ユーザー設定
  theme: text("theme", { enum: ["light", "dark", "system"] })
    .notNull()
    .default("system"),
  showNsfw: integer("show_nsfw", { mode: "boolean" }).notNull().default(false),
  // サイト管理者フラグ
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
  scope: text("scope"),
  idToken: text("id_token"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// =====================================================================
// アプリケーションテーブル
// =====================================================================

// グループ (コミュニティ)
export const community = sqliteTable(
  "community",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(), // URL用: /g/:slug
    title: text("title").notNull(),
    description: text("description"),
    iconImage: text("icon_image"), // グループアイコン（R2 URL）
    bannerImage: text("banner_image"), // グループ背景/バナー（R2 URL）
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    memberCount: integer("member_count").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    slugIdx: index("community_slug_idx").on(t.slug),
  }),
);

// グループのメンバーシップ（購読 + ロール）
export const communityMember = sqliteTable(
  "community_member",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["member", "moderator"] })
      .notNull()
      .default("member"),
    joinedAt: integer("joined_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // 二重購読防止
    uniqMember: unique("community_member_uniq").on(t.communityId, t.userId),
    userIdx: index("community_member_user_idx").on(t.userId),
  }),
);

// 投稿
export const post = sqliteTable(
  "post",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["text", "link", "image"] })
      .notNull()
      .default("text"),
    title: text("title").notNull(),
    body: text("body"), // text投稿のMarkdown本文
    url: text("url"), // link投稿のURL
    imageKey: text("image_key"), // image投稿のR2キー
    score: integer("score").notNull().default(0), // up - down の集計
    commentCount: integer("comment_count").notNull().default(0),
    flairId: text("flair_id"), // 投稿フレア（flair.id、FKはアプリ側で担保）
    isNsfw: integer("is_nsfw", { mode: "boolean" }).notNull().default(false),
    isSpoiler: integer("is_spoiler", { mode: "boolean" }).notNull().default(false),
    isLocked: integer("is_locked", { mode: "boolean" }).notNull().default(false),
    isPinned: integer("is_pinned", { mode: "boolean" }).notNull().default(false),
    isDeleted: integer("is_deleted", { mode: "boolean" })
      .notNull()
      .default(false),
    editedAt: integer("edited_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    communityIdx: index("post_community_idx").on(t.communityId),
    authorIdx: index("post_author_idx").on(t.authorId),
    createdIdx: index("post_created_idx").on(t.createdAt),
    scoreIdx: index("post_score_idx").on(t.score),
  }),
);

// コメント（ツリー構造: parentId で親コメントを参照）
export const comment = sqliteTable(
  "comment",
  {
    id: text("id").primaryKey(),
    postId: text("post_id")
      .notNull()
      .references(() => post.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    parentId: text("parent_id"), // nullなら最上位。自己参照（FKはアプリ側で担保）
    body: text("body").notNull(),
    score: integer("score").notNull().default(0),
    isDeleted: integer("is_deleted", { mode: "boolean" })
      .notNull()
      .default(false),
    editedAt: integer("edited_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    postIdx: index("comment_post_idx").on(t.postId),
    parentIdx: index("comment_parent_idx").on(t.parentId),
    authorIdx: index("comment_author_idx").on(t.authorId),
  }),
);

// 投票（投稿・コメント共通。二重投票防止のユニーク制約つき）
export const vote = sqliteTable(
  "vote",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: ["post", "comment"] }).notNull(),
    targetId: text("target_id").notNull(),
    value: integer("value").notNull(), // 1 (up) または -1 (down)
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    // 1ユーザー1ターゲットにつき1票（二重投票防止）
    uniqVote: unique("vote_uniq").on(t.userId, t.targetType, t.targetId),
    targetIdx: index("vote_target_idx").on(t.targetType, t.targetId),
  }),
);

// 通報
export const report = sqliteTable(
  "report",
  {
    id: text("id").primaryKey(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: ["post", "comment"] }).notNull(),
    targetId: text("target_id").notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["open", "resolved", "dismissed"] })
      .notNull()
      .default("open"),
    handledBy: text("handled_by"), // 対応したmodのuserId
    resolvedAt: integer("resolved_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    targetIdx: index("report_target_idx").on(t.targetType, t.targetId),
    statusIdx: index("report_status_idx").on(t.status),
  }),
);

// 保存（ブックマーク）。投稿・コメント共通。
export const saved = sqliteTable(
  "saved",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: ["post", "comment"] }).notNull(),
    targetId: text("target_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    uniqSaved: unique("saved_uniq").on(t.userId, t.targetType, t.targetId),
    userIdx: index("saved_user_idx").on(t.userId),
  }),
);

// 通知
export const notification = sqliteTable(
  "notification",
  {
    id: text("id").primaryKey(),
    userId: text("user_id") // 受信者
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type", {
      enum: ["comment_reply", "post_reply", "mention", "mod", "system", "follow"],
    }).notNull(),
    actorId: text("actor_id"), // 行為者（通知を発生させたユーザー）
    targetType: text("target_type", { enum: ["post", "comment", "message"] }),
    targetId: text("target_id"),
    postId: text("post_id"), // 遷移先の投稿
    excerpt: text("excerpt"), // 本文抜粋
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    userIdx: index("notification_user_idx").on(t.userId, t.isRead),
    createdIdx: index("notification_created_idx").on(t.createdAt),
  }),
);

// DM 会話（1:1）。user1Id < user2Id となるよう正規化して1ペア1行。
// 受信箱の一覧・並び替え・プレビューを高速化するためのキャッシュ行。
export const conversation = sqliteTable(
  "conversation",
  {
    id: text("id").primaryKey(),
    user1Id: text("user1_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    user2Id: text("user2_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastMessageAt: integer("last_message_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    lastMessageText: text("last_message_text"), // プレビュー（短縮）
    lastSenderId: text("last_sender_id"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    uniqPair: unique("conversation_pair_uniq").on(t.user1Id, t.user2Id),
    user1Idx: index("conversation_user1_idx").on(t.user1Id, t.lastMessageAt),
    user2Idx: index("conversation_user2_idx").on(t.user2Id, t.lastMessageAt),
  }),
);

// ダイレクトメッセージ
export const message = sqliteTable(
  "message",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "cascade",
    }),
    senderId: text("sender_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    recipientIdx: index("message_recipient_idx").on(t.recipientId, t.isRead),
    pairIdx: index("message_pair_idx").on(t.senderId, t.recipientId),
    convIdx: index("message_conv_idx").on(t.conversationId, t.createdAt),
  }),
);

// グループBAN（ユーザー単位）
export const ban = sqliteTable(
  "ban",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    bannedBy: text("banned_by").notNull(),
    reason: text("reason"),
    until: integer("until", { mode: "timestamp" }), // nullなら無期限
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    uniqBan: unique("ban_uniq").on(t.communityId, t.userId),
  }),
);

// 投稿フレア定義
export const flair = sqliteTable(
  "flair",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color"), // 任意のラベル色
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    communityIdx: index("flair_community_idx").on(t.communityId),
  }),
);

// グループルール
export const communityRule = sqliteTable(
  "community_rule",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    order: integer("order").notNull().default(0),
  },
  (t) => ({
    communityIdx: index("rule_community_idx").on(t.communityId),
  }),
);

// モデレーションログ
export const modLog = sqliteTable(
  "mod_log",
  {
    id: text("id").primaryKey(),
    communityId: text("community_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    modId: text("mod_id").notNull(),
    action: text("action").notNull(), // remove_post, ban_user, lock, pin, resolve_report ...
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: text("detail"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    communityIdx: index("modlog_community_idx").on(t.communityId),
  }),
);

// ユーザーフォロー
export const follow = sqliteTable(
  "follow",
  {
    id: text("id").primaryKey(),
    followerId: text("follower_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    followingId: text("following_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    uniqFollow: unique("follow_uniq").on(t.followerId, t.followingId),
    followingIdx: index("follow_following_idx").on(t.followingId),
  }),
);

// ユーザーブロック
export const block = sqliteTable(
  "block",
  {
    id: text("id").primaryKey(),
    blockerId: text("blocker_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    uniqBlock: unique("block_uniq").on(t.blockerId, t.blockedId),
  }),
);

// 固定投稿（インスタのハイライト風ストーリー）。ユーザーが自分のプロフィールに
// 画像＋キャプションのカードを固定でき、ホームのストーリーレールから閲覧できる。
export const storyItem = sqliteTable(
  "story_item",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    imageKey: text("image_key"), // R2 キー（任意）
    caption: text("caption"), // キャプション（任意）
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => ({
    userIdx: index("story_user_idx").on(t.userId),
  }),
);

// =====================================================================
// リレーション定義 (Drizzle のリレーショナルクエリ用)
// =====================================================================

export const userRelations = relations(user, ({ many }) => ({
  posts: many(post),
  comments: many(comment),
  memberships: many(communityMember),
}));

export const communityRelations = relations(community, ({ one, many }) => ({
  creator: one(user, {
    fields: [community.createdBy],
    references: [user.id],
  }),
  posts: many(post),
  members: many(communityMember),
}));

export const communityMemberRelations = relations(communityMember, ({ one }) => ({
  community: one(community, {
    fields: [communityMember.communityId],
    references: [community.id],
  }),
  user: one(user, {
    fields: [communityMember.userId],
    references: [user.id],
  }),
}));

export const postRelations = relations(post, ({ one, many }) => ({
  community: one(community, {
    fields: [post.communityId],
    references: [community.id],
  }),
  author: one(user, {
    fields: [post.authorId],
    references: [user.id],
  }),
  comments: many(comment),
}));

export const commentRelations = relations(comment, ({ one }) => ({
  post: one(post, {
    fields: [comment.postId],
    references: [post.id],
  }),
  author: one(user, {
    fields: [comment.authorId],
    references: [user.id],
  }),
}));

// 型エクスポート
export type User = typeof user.$inferSelect;
export type Community = typeof community.$inferSelect;
export type Post = typeof post.$inferSelect;
export type Comment = typeof comment.$inferSelect;
export type Vote = typeof vote.$inferSelect;
export type Report = typeof report.$inferSelect;
export type Saved = typeof saved.$inferSelect;
export type Notification = typeof notification.$inferSelect;
export type Message = typeof message.$inferSelect;
export type Conversation = typeof conversation.$inferSelect;
export type Ban = typeof ban.$inferSelect;
export type Flair = typeof flair.$inferSelect;
export type CommunityRule = typeof communityRule.$inferSelect;
export type ModLog = typeof modLog.$inferSelect;
export type Follow = typeof follow.$inferSelect;
export type Block = typeof block.$inferSelect;
