import { eq, and, desc, inArray, count } from "drizzle-orm";
import { createDb, type DB } from "../db";
import { post, community, user as userTable, vote, comment, communityMember } from "../db/schema";
import { hotScore } from "./utils";

// SSR ページから使う読み取りクエリ。API と同じ D1 を直接参照する。

export function dbFromLocals(locals: App.Locals): DB {
  const env = (locals as any).runtime.env as CloudflareEnv;
  return createDb(env.DB);
}

export interface FeedPost {
  id: string;
  type: string;
  title: string;
  body: string | null;
  url: string | null;
  imageKey: string | null;
  score: number;
  commentCount: number;
  createdAt: Date;
  authorName: string;
  communitySlug: string;
  communityTitle: string;
  userVote: number;
}

async function selectPosts(db: DB, where: any, order: any, limit: number, offset: number) {
  return db
    .select({
      id: post.id,
      type: post.type,
      title: post.title,
      body: post.body,
      url: post.url,
      imageKey: post.imageKey,
      score: post.score,
      commentCount: post.commentCount,
      createdAt: post.createdAt,
      authorName: userTable.username,
      communitySlug: community.slug,
      communityTitle: community.title,
    })
    .from(post)
    .innerJoin(userTable, eq(post.authorId, userTable.id))
    .innerJoin(community, eq(post.communityId, community.id))
    .where(where)
    .orderBy(order)
    .limit(limit)
    .offset(offset);
}

export async function getFeed(
  db: DB,
  opts: { sort: "hot" | "new" | "top"; communityId?: string | null; limit: number; offset: number },
): Promise<Omit<FeedPost, "userVote">[]> {
  const where = opts.communityId
    ? and(eq(post.isDeleted, false), eq(post.communityId, opts.communityId))
    : eq(post.isDeleted, false);

  if (opts.sort === "new") {
    return selectPosts(db, where, desc(post.createdAt), opts.limit, opts.offset);
  }
  if (opts.sort === "top") {
    return selectPosts(db, where, desc(post.score), opts.limit, opts.offset);
  }
  // hot
  const candidates = await selectPosts(db, where, desc(post.createdAt), 200, 0);
  candidates.sort((a, b) => hotScore(b.score, b.createdAt) - hotScore(a.score, a.createdAt));
  return candidates.slice(opts.offset, opts.offset + opts.limit);
}

// 指定ユーザーの投票を各投稿に付与
export async function attachVotes<T extends { id: string }>(
  db: DB,
  posts: T[],
  userId: string | null,
): Promise<(T & { userVote: number })[]> {
  if (!userId || posts.length === 0) {
    return posts.map((p) => ({ ...p, userVote: 0 }));
  }
  const votes = await db
    .select({ targetId: vote.targetId, value: vote.value })
    .from(vote)
    .where(
      and(
        eq(vote.userId, userId),
        eq(vote.targetType, "post"),
        inArray(
          vote.targetId,
          posts.map((p) => p.id),
        ),
      ),
    );
  const map = new Map(votes.map((v) => [v.targetId, v.value]));
  return posts.map((p) => ({ ...p, userVote: map.get(p.id) ?? 0 }));
}

export async function getCommunityBySlug(db: DB, slug: string) {
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function getAllCommunities(db: DB) {
  return db.select().from(community).orderBy(desc(community.memberCount)).limit(100);
}

// ホーム左カラム用: 指定ユーザーの投稿/コメント/参加グループ数（並列実行）
export async function getUserStats(db: DB, userId: string) {
  const [pRows, cRows, mRows] = await Promise.all([
    db.select({ c: count() }).from(post).where(and(eq(post.authorId, userId), eq(post.isDeleted, false))),
    db.select({ c: count() }).from(comment).where(and(eq(comment.authorId, userId), eq(comment.isDeleted, false))),
    db.select({ c: count() }).from(communityMember).where(eq(communityMember.userId, userId)),
  ]);
  return { posts: pRows[0]?.c ?? 0, comments: cRows[0]?.c ?? 0, communities: mRows[0]?.c ?? 0 };
}

// ポートフォリオ（あなたの投稿）
export async function getUserRecentPosts(db: DB, userId: string, limit: number) {
  return db
    .select({
      id: post.id,
      title: post.title,
      type: post.type,
      imageKey: post.imageKey,
      communitySlug: community.slug,
    })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(and(eq(post.authorId, userId), eq(post.isDeleted, false)))
    .orderBy(desc(post.createdAt))
    .limit(limit);
}

// ユーザーが参加中のグループ（興味タグ用）
export async function getUserCommunities(db: DB, userId: string, limit: number) {
  return db
    .select({ slug: community.slug, title: community.title })
    .from(communityMember)
    .innerJoin(community, eq(communityMember.communityId, community.id))
    .where(eq(communityMember.userId, userId))
    .limit(limit);
}

// 「おすすめ」ストーリー用: 最近投稿したユーザー（重複除去）
export async function getActiveAuthors(
  db: DB,
  limit: number,
): Promise<{ username: string; name: string; image: string | null }[]> {
  const rows = await db
    .select({
      username: userTable.username,
      name: userTable.name,
      image: userTable.image,
      createdAt: post.createdAt,
    })
    .from(post)
    .innerJoin(userTable, eq(post.authorId, userTable.id))
    .where(eq(post.isDeleted, false))
    .orderBy(desc(post.createdAt))
    .limit(80);
  const seen = new Set<string>();
  const out: { username: string; name: string; image: string | null }[] = [];
  for (const r of rows) {
    if (seen.has(r.username)) continue;
    seen.add(r.username);
    out.push({ username: r.username, name: r.name, image: r.image });
    if (out.length >= limit) break;
  }
  return out;
}

// グループのモデレーター（右サイドバー用）
export async function getCommunityModerators(db: DB, communityId: string, limit = 12) {
  return db
    .select({ username: userTable.username, name: userTable.name, image: userTable.image })
    .from(communityMember)
    .innerJoin(userTable, eq(communityMember.userId, userTable.id))
    .where(and(eq(communityMember.communityId, communityId), eq(communityMember.role, "moderator")))
    .limit(limit);
}

export async function getPostDetail(db: DB, id: string, userId: string | null) {
  const rows = await selectPosts(db, and(eq(post.id, id), eq(post.isDeleted, false)), desc(post.createdAt), 1, 0);
  if (!rows.length) return null;
  const [withVote] = await attachVotes(db, rows, userId);
  return withVote;
}
