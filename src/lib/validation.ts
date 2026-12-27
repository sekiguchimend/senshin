import { z } from "zod";

// ルーティングや役割と衝突する予約語（slug / username 共通）
const RESERVED = new Set([
  "api", "admin", "administrator", "settings", "me", "login", "logout", "register",
  "search", "submit", "groups", "group", "messages", "message", "notifications",
  "mod", "moderator", "u", "g", "reset", "forgot", "about", "help", "support",
  "null", "undefined", "root", "system", "cluchii", "clutchii", "staff", "official",
]);

// グループ slug: 英数字・アンダースコア・ハイフン、3〜30文字
export const slugSchema = z
  .string()
  .min(3)
  .max(30)
  .regex(/^[a-z0-9_-]+$/, "小文字英数字・ハイフン・アンダースコアのみ使用できます")
  .refine((s) => !RESERVED.has(s.toLowerCase()), "この名前は使用できません");

// username: 英数字・アンダースコア、3〜20文字
export const usernameSchema = z
  .string()
  .min(3)
  .max(20)
  .regex(/^[a-zA-Z0-9_]+$/, "英数字とアンダースコアのみ使用できます")
  .refine((s) => !RESERVED.has(s.toLowerCase()), "このユーザー名は使用できません");

export const signUpSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  username: usernameSchema,
  name: z.string().min(1).max(50).optional(),
});

export const signInSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const createCommunitySchema = z.object({
  slug: slugSchema,
  title: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  iconImage: z.string().max(500).optional().nullable(),
  bannerImage: z.string().max(500).optional().nullable(),
  visibility: z.enum(["public", "private"]).optional(),
});

// グループ編集（モデレーターのみ）。slug は変更不可。
export const updateCommunitySchema = z.object({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional().nullable(),
  iconImage: z.string().max(500).optional().nullable(),
  bannerImage: z.string().max(500).optional().nullable(),
  visibility: z.enum(["public", "private"]).optional(),
});

export const createPostSchema = z
  .object({
    communitySlug: slugSchema,
    type: z.enum(["text", "link", "image", "poll", "chat"]),
    title: z.string().min(1).max(300),
    body: z.string().max(40000).optional(),
    url: z.string().url().max(2000).optional(),
    imageKey: z.string().max(300).optional(),
    imageKeys: z.array(z.string().max(300)).max(8).optional(), // 複数画像（ギャラリー）
    pollOptions: z.array(z.string().trim().min(1).max(100)).min(2).max(6).optional(),
    pollMultiple: z.boolean().optional(),        // 複数選択可
    pollDays: z.number().int().min(1).max(30).optional(), // 投票期限（日数。未指定=無期限）
    publishAt: z.number().int().optional(),      // 予約公開（epoch秒。未来のみ有効）
    crosspostOfId: z.string().max(40).optional().nullable(),
    isNsfw: z.boolean().optional(),
    isSpoiler: z.boolean().optional(),
    flairId: z.string().max(40).optional().nullable(),
    // 使い捨てチャット: 入室を許可するユーザー名（指定時は限定公開。未指定=グループ全員）
    chatAllowedUsernames: z.array(usernameSchema).max(50).optional(),
  })
  .refine((d) => d.type !== "link" || !!d.url, {
    message: "リンク投稿には URL が必要です",
    path: ["url"],
  })
  .refine((d) => d.type !== "image" || !!d.imageKey || (d.imageKeys && d.imageKeys.length > 0), {
    message: "画像投稿には画像が必要です",
    path: ["imageKey"],
  })
  .refine((d) => d.type !== "poll" || (d.pollOptions && d.pollOptions.length >= 2), {
    message: "投票には2つ以上の選択肢が必要です",
    path: ["pollOptions"],
  });

// 使い捨てチャットの発言
export const sendChatMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const updatePostSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  body: z.string().max(40000).optional(),
  isNsfw: z.boolean().optional(),
  isSpoiler: z.boolean().optional(),
});

export const createCommentSchema = z.object({
  body: z.string().min(1).max(10000),
  parentId: z.string().optional(),
});

export const updateCommentSchema = z.object({
  body: z.string().min(1).max(10000),
});

export const voteSchema = z.object({
  targetType: z.enum(["post", "comment"]),
  targetId: z.string().min(1),
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)]), // 0 は取り消し
});

export const reportSchema = z.object({
  targetType: z.enum(["post", "comment"]),
  targetId: z.string().min(1),
  reason: z.string().min(1).max(500),
});

// ダイレクトメッセージ
export const sendMessageSchema = z
  .object({
    body: z.string().max(4000).optional().default(""),
    // 画像添付の R2 キー。/api/upload が返す uploads/<uid>/<id>.<ext> 形式のみ許可（任意URL混入を防ぐ）。
    imageKey: z
      .string()
      .max(300)
      .regex(/^uploads\/[A-Za-z0-9_\-/]+\.(jpe?g|png|gif|webp)$/)
      .optional(),
  })
  // 本文か画像のどちらかは必須。
  .refine((d) => (d.body?.trim().length ?? 0) > 0 || !!d.imageKey, {
    message: "本文か画像が必要です",
  });

export const feedQuerySchema = z.object({
  sort: z.enum(["hot", "new", "top"]).default("hot"),
  community: z.string().optional(),
  // page上限で深いページネーション（巨大offset=高コストなD1走査）を防ぐ
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

// ユーザー設定（部分更新）
export const updateSettingsSchema = z.object({
  theme: z.enum(["light", "dark", "system"]).optional(),
  showNsfw: z.boolean().optional(),
  notifyReplies: z.boolean().optional(),
  notifyFollows: z.boolean().optional(),
  notifyMentions: z.boolean().optional(),
  notifyMessages: z.boolean().optional(),
  notifyLikes: z.boolean().optional(),
});

// Web Push 購読
export const pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
  // 購読ローテーション時の旧 endpoint（あれば死に行を掃除する）
  oldEndpoint: z.string().url().max(1000).optional(),
});
export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(1000),
});

// モデレーション: BAN / モデレーター管理
export const banSchema = z.object({
  username: usernameSchema,
  reason: z.string().trim().max(500).optional().nullable(),
  days: z.number().int().min(1).max(3650).optional().nullable(), // 省略で無期限
});
export const modUserSchema = z.object({
  username: usernameSchema,
});

// 投稿フレア。color はインライン style に入るため16進カラーに限定（CSS注入対策）。
export const createFlairSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{3,8}$/, "色は16進表記（例 #5865F2）で指定してください")
    .optional()
    .nullable(),
});

// グループルール
export const createRuleSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional().nullable(),
});
export const updateRuleSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  order: z.number().int().min(0).max(1000).optional(),
});

export const searchQuerySchema = z.object({
  q: z.string().min(1).max(200),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
