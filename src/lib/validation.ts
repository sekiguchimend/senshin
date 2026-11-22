import { z } from "zod";

// グループ slug: 英数字・アンダースコア・ハイフン、3〜30文字
export const slugSchema = z
  .string()
  .min(3)
  .max(30)
  .regex(/^[a-z0-9_-]+$/, "小文字英数字・ハイフン・アンダースコアのみ使用できます");

// username: 英数字・アンダースコア、3〜20文字
export const usernameSchema = z
  .string()
  .min(3)
  .max(20)
  .regex(/^[a-zA-Z0-9_]+$/, "英数字とアンダースコアのみ使用できます");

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
});

// グループ編集（モデレーターのみ）。slug は変更不可。
export const updateCommunitySchema = z.object({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional().nullable(),
  iconImage: z.string().max(500).optional().nullable(),
  bannerImage: z.string().max(500).optional().nullable(),
});

export const createPostSchema = z
  .object({
    communitySlug: slugSchema,
    type: z.enum(["text", "link", "image"]),
    title: z.string().min(1).max(300),
    body: z.string().max(40000).optional(),
    url: z.string().url().max(2000).optional(),
    imageKey: z.string().max(300).optional(),
  })
  .refine((d) => d.type !== "link" || !!d.url, {
    message: "リンク投稿には URL が必要です",
    path: ["url"],
  })
  .refine((d) => d.type !== "image" || !!d.imageKey, {
    message: "画像投稿には画像が必要です",
    path: ["imageKey"],
  });

export const updatePostSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  body: z.string().max(40000).optional(),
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
export const sendMessageSchema = z.object({
  body: z.string().min(1).max(4000),
});

export const feedQuerySchema = z.object({
  sort: z.enum(["hot", "new", "top"]).default("hot"),
  community: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export const searchQuerySchema = z.object({
  q: z.string().min(1).max(200),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
