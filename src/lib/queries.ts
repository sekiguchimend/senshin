import { eq, and, or, desc, gte, lte, isNull, inArray, notInArray, count, sql } from "drizzle-orm";
import { createDb, type DB } from "../db";
import { post, community, user as userTable, vote, comment, communityMember, storyItem, saved, block, flair, postHide, pollOption, pollVote, postImage, follow, chatRoom, chatParticipant } from "../db/schema";
import { asc } from "drizzle-orm";
import { hotScore } from "./utils";
import { feedScore, loadViewerContext, bumpImpressions } from "./feed-signals";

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
  impressions?: number;
  opens?: number;
  communityId?: string;
  authorId?: string;
  createdAt: Date;
  isNsfw: boolean;
  isSpoiler: boolean;
  isLocked: boolean;
  isPinned: boolean;
  editedAt: Date | null;
  flairName: string | null;
  flairColor: string | null;
  crosspostOfId: string | null;
  authorName: string;
  authorImage: string | null;
  communitySlug: string;
  communityTitle: string;
  communityIcon: string | null;
  userVote: number;
  pollExpiresAt: Date | null;
  pollMultiple: boolean;
  publishAt: Date | null;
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
      impressions: post.impressions,
      opens: post.opens,
      communityId: post.communityId,
      authorId: post.authorId,
      createdAt: post.createdAt,
      isNsfw: post.isNsfw,
      isSpoiler: post.isSpoiler,
      isLocked: post.isLocked,
      isPinned: post.isPinned,
      editedAt: post.editedAt,
      pollExpiresAt: post.pollExpiresAt,
      pollMultiple: post.pollMultiple,
      publishAt: post.publishAt,
      flairName: flair.name,
      flairColor: flair.color,
      crosspostOfId: post.crosspostOfId,
      authorName: userTable.username,
      authorImage: userTable.image,
      communitySlug: community.slug,
      communityTitle: community.title,
      communityIcon: community.iconImage,
    })
    .from(post)
    .innerJoin(userTable, eq(post.authorId, userTable.id))
    .innerJoin(community, eq(post.communityId, community.id))
    .leftJoin(flair, eq(post.flairId, flair.id))
    .where(where)
    .orderBy(order)
    .limit(limit)
    .offset(offset);
}

// 閲覧者が参加しているグループID一覧（非公開グループの閲覧可否判定に使う）
export async function getViewerCommunityIds(db: DB, viewerId: string | null): Promise<string[]> {
  if (!viewerId) return [];
  const rows = await db
    .select({ communityId: communityMember.communityId })
    .from(communityMember)
    .where(eq(communityMember.userId, viewerId));
  return rows.map((r) => r.communityId);
}

// 投稿の可視性条件（community を JOIN しているクエリで使用）。
// 公開グループは誰でも閲覧可。非公開グループはメンバー、または自分の投稿のみ閲覧可。
export function postVisibilityCond(viewerId: string | null, memberCommunityIds: string[]) {
  const ors: any[] = [eq(community.visibility, "public")];
  if (memberCommunityIds.length) ors.push(inArray(post.communityId, memberCommunityIds));
  if (viewerId) ors.push(eq(post.authorId, viewerId));
  return ors.length === 1 ? ors[0] : or(...ors);
}

// 単一投稿が閲覧者に見えてよいか（非公開グループの投稿はメンバー/作者のみ）。
// /:id/revisions や /:id/poll など、個別取得エンドポイントの可視性ガードに使う。
export async function canViewPost(db: DB, postId: string, viewerId: string | null): Promise<boolean> {
  const rows = await db
    .select({ visibility: community.visibility, authorId: post.authorId, communityId: post.communityId })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(eq(post.id, postId))
    .limit(1);
  if (!rows.length) return false;
  const r = rows[0];
  if (r.visibility !== "private") return true;
  if (viewerId && r.authorId === viewerId) return true;
  if (!viewerId) return false;
  const mem = await db
    .select({ id: communityMember.id })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, r.communityId), eq(communityMember.userId, viewerId)))
    .limit(1);
  return mem.length > 0;
}

// 閲覧者が関わるブロック関係（双方向）の相手ユーザーID一覧
export async function getBlockedUserIds(db: DB, viewerId: string): Promise<string[]> {
  const rows = await db
    .select({ blocker: block.blockerId, blocked: block.blockedId })
    .from(block)
    .where(or(eq(block.blockerId, viewerId), eq(block.blockedId, viewerId)));
  const set = new Set<string>();
  for (const r of rows) set.add(r.blocker === viewerId ? r.blocked : r.blocker);
  return [...set];
}

export async function getFeed(
  db: DB,
  opts: {
    sort: "hot" | "new" | "top" | "rising";
    communityId?: string | null;
    limit: number;
    offset: number;
    viewerId?: string | null;
    showNsfw?: boolean;
    subscribedOnly?: boolean; // 購読グループに限定（パーソナライズフィード）
    countImpressions?: boolean; // hot 配信時に表示数を加算（メインフィードのみ true）
    excludeFollowed?: boolean; // フォロー済みユーザーの投稿を除外（ホーム=発見フィード用）
    kv?: KVNamespace; // 指定時 hot のランキング結果を短TTLでキャッシュ（毎ページ再計算の回避）
    waitUntil?: (p: Promise<unknown>) => void; // impressions 加算等を応答ブロックせず裏で実行
  },
): Promise<Omit<FeedPost, "userVote">[]> {
  const conds: any[] = [eq(post.isDeleted, false)];
  if (opts.communityId) conds.push(eq(post.communityId, opts.communityId));
  if (!opts.showNsfw) conds.push(eq(post.isNsfw, false));
  // 予約投稿: 公開時刻が未来のものは作者本人以外には出さない
  const published = or(isNull(post.publishAt), lte(post.publishAt, new Date()));
  conds.push(opts.viewerId ? or(published, eq(post.authorId, opts.viewerId)) : published);

  // 閲覧者の参加グループ（非公開グループの可視性判定 + 購読フィルタで共用）
  const memberIds = await getViewerCommunityIds(db, opts.viewerId ?? null);

  // ブロックしている/された相手の投稿を除外
  if (opts.viewerId) {
    const blocked = await getBlockedUserIds(db, opts.viewerId);
    if (blocked.length) conds.push(notInArray(post.authorId, blocked));
    // 非表示にした投稿を除外
    const hidden = await db
      .select({ postId: postHide.postId })
      .from(postHide)
      .where(eq(postHide.userId, opts.viewerId));
    if (hidden.length) conds.push(notInArray(post.id, hidden.map((h) => h.postId)));
    // フォロー済みユーザーの投稿を除外（ホームは「まだ知らない投稿」を見せる発見フィードにする）
    if (opts.excludeFollowed) {
      const following = await db
        .select({ id: follow.followingId })
        .from(follow)
        .where(eq(follow.followerId, opts.viewerId));
      if (following.length) conds.push(notInArray(post.authorId, following.map((f) => f.id)));
    }
  }

  // 非公開グループの投稿は、メンバー / 作者本人にのみ見せる
  conds.push(postVisibilityCond(opts.viewerId ?? null, memberIds));

  // 購読グループのみ（ログイン時のパーソナライズ）
  if (opts.subscribedOnly && opts.viewerId) {
    if (memberIds.length) conds.push(inArray(post.communityId, memberIds));
    else return []; // 未購読なら空（呼び出し側で全体フィードにフォールバック）
  }
  const where = and(...conds);

  if (opts.sort === "new") {
    return selectPosts(db, where, desc(post.createdAt), opts.limit, opts.offset);
  }
  if (opts.sort === "top") {
    return selectPosts(db, where, desc(post.score), opts.limit, opts.offset);
  }
  if (opts.sort === "rising") {
    // 急上昇: 直近48時間の投稿を、スコア/経過時間（勢い）で並べる
    const cutoff = new Date(Date.now() - 48 * 3600 * 1000);
    const recent = await selectPosts(db, and(where, gte(post.createdAt, cutoff)), desc(post.createdAt), 300, 0);
    recent.sort((a, b) => risingScore(b) - risingScore(a));
    return recent.slice(opts.offset, opts.offset + opts.limit);
  }
  // hot = フィードアルゴリズム本体。反応率(ベイズ)×鮮度 + 探索 + 個人化(親和性/フォロー) で並べる。

  // 表示数の加算（反応率の分母）。応答をブロックせず裏で行う（waitUntil があれば）。
  const bumpDelivered = (ids: string[]) => {
    if (!opts.countImpressions || !ids.length) return;
    const task = bumpImpressions(db, ids);
    if (opts.waitUntil) opts.waitUntil(task);
    else void task.catch(() => {});
  };

  // 候補を取得してスコアリング。ウィンドウは CPU を抑えるため控えめに上限する
  // （深いページでも最大600件までをランキング。無限スクロールの実用範囲は十分カバー）。
  const windowSize = Math.min(600, (opts.offset + opts.limit) * 3 + 200);
  const candidates = await selectPosts(db, where, desc(post.createdAt), windowSize, 0);
  const ctx = await loadViewerContext(db, opts.viewerId ?? null);
  const now = Date.now();
  // スコアは一度だけ計算（比較のたびの再計算を避ける）
  const scored = candidates.map((p) => ({ p, s: feedScore(p as any, ctx, now) }));
  scored.sort((a, b) => {
    if (a.p.isPinned !== b.p.isPinned) return a.p.isPinned ? -1 : 1;
    return b.s - a.s;
  });
  // 多様性キャップ: 同一著者/同一グループの連続・偏りを抑える（上限超過分は後方へ回す）。
  // 単一グループしか無い場合などは自然にそのままの順になる（害なし）。
  const MAX_PER_AUTHOR = 3;
  const MAX_PER_COMMUNITY = 6;
  const kept: typeof scored = [];
  const overflow: typeof scored = [];
  const authorCount = new Map<string, number>();
  const commCount = new Map<string, number>();
  for (const x of scored) {
    if (x.p.isPinned) { kept.push(x); continue; }
    const a = (x.p as any).authorId ?? "";
    const cm = (x.p as any).communityId ?? "";
    const an = authorCount.get(a) ?? 0;
    const cn = commCount.get(cm) ?? 0;
    if (an < MAX_PER_AUTHOR && cn < MAX_PER_COMMUNITY) {
      kept.push(x);
      authorCount.set(a, an + 1);
      commCount.set(cm, cn + 1);
    } else {
      overflow.push(x);
    }
  }
  const ordered = kept.concat(overflow);

  const pageItems = ordered.slice(opts.offset, opts.offset + opts.limit).map((x) => x.p);
  bumpDelivered(pageItems.map((p) => p.id));
  return pageItems;
}

function risingScore(p: { score: number; createdAt: Date }): number {
  const hours = Math.max(0.5, (Date.now() - p.createdAt.getTime()) / 3600000);
  return p.score / hours;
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

// 投票(poll)・複数画像を各投稿に付与（一括ロードで N+1 を回避）
export async function attachExtras<T extends { id: string; type: string }>(
  db: DB,
  posts: T[],
  userId: string | null,
): Promise<(T & { poll?: { options: { id: string; text: string; voteCount: number }[]; votedOptionIds: string[] }; images?: string[]; chat?: { endsAt: number; ended: boolean; participants: { username: string; name: string | null; image: string | null }[] } })[]> {
  const pollIds = posts.filter((p) => p.type === "poll").map((p) => p.id);
  const imageIds = posts.filter((p) => p.type === "image").map((p) => p.id);
  const chatIds = posts.filter((p) => p.type === "chat").map((p) => p.id);
  const optMap = new Map<string, { id: string; text: string; voteCount: number }[]>();
  const votedMap = new Map<string, string[]>();
  const imgMap = new Map<string, string[]>();
  const chatMap = new Map<string, { endsAt: number; ended: boolean; participants: { username: string; name: string | null; image: string | null }[] }>();

  if (pollIds.length) {
    const opts = await db
      .select({ id: pollOption.id, postId: pollOption.postId, text: pollOption.text, voteCount: pollOption.voteCount })
      .from(pollOption)
      .where(inArray(pollOption.postId, pollIds))
      .orderBy(asc(pollOption.position));
    for (const o of opts) {
      if (!optMap.has(o.postId)) optMap.set(o.postId, []);
      optMap.get(o.postId)!.push({ id: o.id, text: o.text, voteCount: o.voteCount });
    }
    if (userId) {
      const pv = await db
        .select({ postId: pollVote.postId, optionId: pollVote.optionId })
        .from(pollVote)
        .where(and(eq(pollVote.userId, userId), inArray(pollVote.postId, pollIds)));
      for (const v of pv) {
        if (!votedMap.has(v.postId)) votedMap.set(v.postId, []);
        votedMap.get(v.postId)!.push(v.optionId);
      }
    }
  }
  if (imageIds.length) {
    const imgs = await db
      .select({ postId: postImage.postId, imageKey: postImage.imageKey })
      .from(postImage)
      .where(inArray(postImage.postId, imageIds))
      .orderBy(asc(postImage.position));
    for (const im of imgs) {
      if (!imgMap.has(im.postId)) imgMap.set(im.postId, []);
      imgMap.get(im.postId)!.push(im.imageKey);
    }
  }

  // 使い捨てチャット: ルーム(終了時刻)と参加者をバッチ取得（投稿ごとのN+1を避ける）
  if (chatIds.length) {
    const rooms = await db
      .select({ roomId: chatRoom.id, postId: chatRoom.postId, endsAt: chatRoom.endsAt })
      .from(chatRoom)
      .where(inArray(chatRoom.postId, chatIds));
    const roomToPost = new Map<string, string>();
    const now = Date.now();
    for (const r of rooms) {
      roomToPost.set(r.roomId, r.postId);
      chatMap.set(r.postId, { endsAt: r.endsAt.getTime(), ended: now >= r.endsAt.getTime(), participants: [] });
    }
    const roomIds = rooms.map((r) => r.roomId);
    if (roomIds.length) {
      const parts = await db
        .select({ roomId: chatParticipant.roomId, username: userTable.username, name: userTable.name, image: userTable.image })
        .from(chatParticipant)
        .innerJoin(userTable, eq(chatParticipant.userId, userTable.id))
        .where(inArray(chatParticipant.roomId, roomIds))
        .orderBy(asc(chatParticipant.joinedAt));
      for (const pt of parts) {
        const postId = roomToPost.get(pt.roomId);
        if (postId && chatMap.has(postId)) {
          chatMap.get(postId)!.participants.push({ username: pt.username, name: pt.name, image: pt.image });
        }
      }
    }
  }

  return posts.map((p) => ({
    ...p,
    poll: p.type === "poll" ? { options: optMap.get(p.id) ?? [], votedOptionIds: votedMap.get(p.id) ?? [] } : undefined,
    images: p.type === "image" ? imgMap.get(p.id) : undefined,
    chat: p.type === "chat" ? chatMap.get(p.id) : undefined,
  }));
}

export async function getCommunityBySlug(db: DB, slug: string) {
  const rows = await db.select().from(community).where(eq(community.slug, slug)).limit(1);
  return rows[0] ?? null;
}

// コメントのツリーを構築して返す（API /posts/:id/comments と投稿ページSSRで共用）。
// 本体・ブロック・自分の投票・集計を並列取得し、ネストツリーをスコア順で返す。
// limit を渡すと createdAt 昇順で先頭 N 件だけ取得する（初期表示の負荷を抑える）。
// 昇順なので親は必ず子より前に入り、返信が親無しで孤立することはない。
// total も返すので、呼び出し側は「もっと見る」が必要か判断できる。
export async function getCommentTree(db: DB, postId: string, viewerId: string | null, limit?: number) {
  const baseSelect = db
    .select({
      id: comment.id,
      postId: comment.postId,
      authorId: comment.authorId,
      parentId: comment.parentId,
      body: comment.body,
      score: comment.score,
      isDeleted: comment.isDeleted,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      authorName: userTable.username,
      authorImage: userTable.image,
    })
    .from(comment)
    .innerJoin(userTable, eq(comment.authorId, userTable.id))
    .where(eq(comment.postId, postId));

  // limit 指定時のみ総数を別途取得（「もっと見る」判定用）。
  const [rows, totalRows] = await Promise.all([
    limit != null ? baseSelect.orderBy(asc(comment.createdAt)).limit(limit) : baseSelect,
    limit != null
      ? db.select({ n: count() }).from(comment).where(eq(comment.postId, postId))
      : Promise.resolve(null),
  ]);
  const total = totalRows ? Number(totalRows[0]?.n ?? 0) : rows.length;

  const ids = rows.map((r) => r.id);

  const [brows, votes, agg] = await Promise.all([
    viewerId
      ? db
          .select({ blocker: block.blockerId, blocked: block.blockedId })
          .from(block)
          .where(or(eq(block.blockerId, viewerId), eq(block.blockedId, viewerId)))
      : Promise.resolve([] as { blocker: string; blocked: string }[]),
    viewerId && ids.length
      ? db
          .select({ targetId: vote.targetId, value: vote.value })
          .from(vote)
          .where(and(eq(vote.userId, viewerId), eq(vote.targetType, "comment"), inArray(vote.targetId, ids)))
      : Promise.resolve([] as { targetId: string; value: number }[]),
    ids.length
      ? db
          .select({ targetId: vote.targetId, value: vote.value, n: count() })
          .from(vote)
          .where(and(eq(vote.targetType, "comment"), inArray(vote.targetId, ids)))
          .groupBy(vote.targetId, vote.value)
      : Promise.resolve([] as { targetId: string; value: number; n: number }[]),
  ]);

  const blockedSet = new Set(brows.map((b) => (b.blocker === viewerId ? b.blocked : b.blocker)));
  const voteMap = new Map(votes.map((v) => [v.targetId, v.value]));
  const upMap = new Map<string, number>();
  const downMap = new Map<string, number>();
  for (const a of agg) {
    if (a.value === 1) upMap.set(a.targetId, a.n);
    else if (a.value === -1) downMap.set(a.targetId, a.n);
  }

  type Node = (typeof rows)[number] & { userVote: number; up: number; down: number; replies: Node[] };
  const nodeMap = new Map<string, Node>();
  const roots: Node[] = [];
  for (const r of rows) {
    const hidden = blockedSet.has(r.authorId);
    nodeMap.set(r.id, {
      ...r,
      body: hidden ? "[ブロック中のユーザーの投稿]" : r.body,
      authorName: hidden ? "ブロック中" : r.authorName,
      authorImage: hidden ? null : r.authorImage,
      userVote: voteMap.get(r.id) ?? 0,
      up: upMap.get(r.id) ?? 0,
      down: downMap.get(r.id) ?? 0,
      replies: [],
    });
  }
  for (const node of nodeMap.values()) {
    if (node.parentId && nodeMap.has(node.parentId)) {
      nodeMap.get(node.parentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortNodes = (nodes: Node[]) => {
    nodes.sort((a, b) => b.score - a.score);
    nodes.forEach((n) => sortNodes(n.replies));
  };
  sortNodes(roots);

  return { comments: roots, total, hasMore: limit != null && rows.length < total };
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
    .select({ slug: community.slug, title: community.title, iconImage: community.iconImage })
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
  // 非公開グループの投稿は、メンバー / 作者本人以外には見せない
  const memberIds = await getViewerCommunityIds(db, userId);
  const rows = await selectPosts(
    db,
    and(eq(post.id, id), eq(post.isDeleted, false), postVisibilityCond(userId, memberIds)),
    desc(post.createdAt),
    1,
    0,
  );
  if (!rows.length) return null;
  // 予約投稿: 公開時刻が未来なら作者本人以外には見せない
  if (rows[0].publishAt && rows[0].publishAt.getTime() > Date.now()) {
    if (!userId) return null;
    const a = await db.select({ authorId: post.authorId }).from(post).where(eq(post.id, id)).limit(1);
    if (a[0]?.authorId !== userId) return null;
  }
  const [withVote] = await attachVotes(db, rows, userId);
  const [withExtras] = await attachExtras(db, [withVote], userId);
  return withExtras;
}
