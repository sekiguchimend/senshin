import { eq, and, desc, inArray, count, sql } from "drizzle-orm";
import { createDb, type DB } from "../db";
import { post, community, user as userTable, vote, comment, communityMember, storyItem, saved } from "../db/schema";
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
  communityIcon: string | null;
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
      communityIcon: community.iconImage,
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
): Promise<(T & { userVote: number; userSaved: boolean })[]> {
  if (!userId || posts.length === 0) {
    return posts.map((p) => ({ ...p, userVote: 0, userSaved: false }));
  }
  const ids = posts.map((p) => p.id);
  const [votes, saves] = await Promise.all([
    db
      .select({ targetId: vote.targetId, value: vote.value })
      .from(vote)
      .where(and(eq(vote.userId, userId), eq(vote.targetType, "post"), inArray(vote.targetId, ids))),
    db
      .select({ targetId: saved.targetId })
      .from(saved)
      .where(and(eq(saved.userId, userId), eq(saved.targetType, "post"), inArray(saved.targetId, ids))),
  ]);
  const map = new Map(votes.map((v) => [v.targetId, v.value]));
  const savedSet = new Set(saves.map((s) => s.targetId));
  return posts.map((p) => ({ ...p, userVote: map.get(p.id) ?? 0, userSaved: savedSet.has(p.id) }));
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

// 固定投稿（ストーリー）を持つユーザー。ホームのストーリーレール用。
// 最後に固定投稿を追加した順。viewerFirstId を渡すとそのユーザーを先頭に寄せる。
export async function getStoryAuthors(
  db: DB,
  limit: number,
  viewerFirstId?: string | null,
): Promise<{ username: string; name: string; image: string | null; count: number; isSelf: boolean }[]> {
  const rows = await db
    .select({
      userId: storyItem.userId,
      username: userTable.username,
      name: userTable.name,
      image: userTable.image,
      count: sql<number>`count(*)`,
      last: sql<number>`max(${storyItem.createdAt})`,
    })
    .from(storyItem)
    .innerJoin(userTable, eq(storyItem.userId, userTable.id))
    .groupBy(storyItem.userId)
    .orderBy(desc(sql`max(${storyItem.createdAt})`))
    .limit(limit);

  const out = rows.map((r) => ({
    username: r.username,
    name: r.name,
    image: r.image,
    count: Number(r.count),
    isSelf: !!viewerFirstId && r.userId === viewerFirstId,
  }));
  // 自分を先頭に
  out.sort((a, b) => (a.isSelf === b.isSelf ? 0 : a.isSelf ? -1 : 1));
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
