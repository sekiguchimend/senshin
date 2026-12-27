import { Hono } from "hono";
import { eq, and, asc, desc, inArray, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { isModerator, isBanned, logMod } from "../permissions";
import { post, community, communityMember, user as userTable, vote, flair, postHide, postRevision, pollOption, pollVote, postImage, chatRoom, chatAllow } from "../../db/schema";
import {
  createPostSchema,
  updatePostSchema,
  feedQuerySchema,
} from "../../lib/validation";
import { genId, hotScore, ownsUploadKey } from "../../lib/utils";
import { getViewerCommunityIds, postVisibilityCond, canViewPost } from "../../lib/queries";
import { rateLimit } from "../../lib/ratelimit";
import { notifyMentions } from "../../lib/notify";
import commentsRouter from "./comments";

const app = new Hono<AppEnv>();

// 投稿フィード（全体 or グループ別、sort: hot/new/top、ページネーション）
app.get("/", async (c) => {
  const db = c.get("db");
  const parsed = feedQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "クエリが不正です" }, 400);
  const { sort, community: communitySlug, page, limit } = parsed.data;
  const offset = (page - 1) * limit;

  // グループ絞り込み
  let communityId: string | null = null;
  if (communitySlug) {
    const cm = await db
      .select({ id: community.id })
      .from(community)
      .where(eq(community.slug, communitySlug))
      .limit(1);
    if (!cm.length) return c.json({ posts: [], page, hasMore: false });
    communityId = cm[0].id;
  }

  // 非公開グループの投稿はメンバー / 作者本人のみ可視
  const viewer = c.get("user");
  const memberIds = await getViewerCommunityIds(db, viewer?.id ?? null);
  const vis = postVisibilityCond(viewer?.id ?? null, memberIds);
  const where = communityId
    ? and(eq(post.isDeleted, false), eq(post.communityId, communityId), vis)
    : and(eq(post.isDeleted, false), vis);

  // new / top はDBでソート。hot はスコアと時刻からアプリ側で算出。
  let rows;
  if (sort === "new") {
    rows = await queryPosts(db, where, desc(post.createdAt), limit, offset);
  } else if (sort === "top") {
    rows = await queryPosts(db, where, desc(post.score), limit, offset);
  } else {
    // hot: 多めに取得して hotScore で並び替え
    const candidates = await queryPosts(db, where, desc(post.createdAt), 200, 0);
    candidates.sort(
      (a, b) => hotScore(b.score, b.createdAt) - hotScore(a.score, a.createdAt),
    );
    rows = candidates.slice(offset, offset + limit);
  }

  const withVotes = await attachUserVotes(c, db, rows);
  return c.json({ posts: withVotes, page, hasMore: rows.length === limit });
});

// 投稿作成
app.post("/", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;

  const rl = await rateLimit(c.env.KV, `post:${u.id}`, 10, 60);
  if (!rl.ok) return c.json({ error: "投稿が多すぎます。少し待ってください" }, 429);

  const body = await c.req.json().catch(() => ({}));
  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "入力が不正です" }, 400);
  }
  const d = parsed.data;

  // 画像キーは自分がアップロードしたものに限定（他人のオブジェクトを参照させない）
  if (d.imageKey && !ownsUploadKey(d.imageKey, u.id)) return c.json({ error: "画像が不正です" }, 400);
  if (d.imageKeys && d.imageKeys.some((k) => !ownsUploadKey(k, u.id))) return c.json({ error: "画像が不正です" }, 400);

  const cm = await db
    .select({ id: community.id, visibility: community.visibility })
    .from(community)
    .where(eq(community.slug, d.communitySlug))
    .limit(1);
  if (!cm.length) return c.json({ error: "グループが見つかりません" }, 404);

  // BANされているユーザーは投稿不可
  if (await isBanned(db, cm[0].id, u.id)) {
    return c.json({ error: "このグループでは投稿できません（BAN）" }, 403);
  }

  // 投稿は参加しているグループにのみ可（公開・非公開とも）。
  const mem = await db
    .select({ id: communityMember.id })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, cm[0].id), eq(communityMember.userId, u.id)))
    .limit(1);
  if (!mem.length) return c.json({ error: "参加しているグループにのみ投稿できます" }, 403);

  // リンク投稿: 同一グループ内の重複URLを検出
  if (d.type === "link" && d.url) {
    const dup = await db
      .select({ id: post.id })
      .from(post)
      .where(and(eq(post.communityId, cm[0].id), eq(post.url, d.url), eq(post.isDeleted, false)))
      .limit(1);
    if (dup.length) {
      return c.json({ error: "このURLは既にこのグループに投稿されています", existingId: dup[0].id }, 409);
    }
  }

  // フレア指定時は当該グループのものか検証
  let flairId: string | null = null;
  if (d.flairId) {
    const f = await db
      .select({ id: flair.id })
      .from(flair)
      .where(and(eq(flair.id, d.flairId), eq(flair.communityId, cm[0].id)))
      .limit(1);
    if (!f.length) return c.json({ error: "フレアが不正です" }, 400);
    flairId = d.flairId;
  }

  // クロスポスト元の検証
  let crosspostOfId: string | null = null;
  if (d.crosspostOfId) {
    const orig = await db
      .select({ id: post.id })
      .from(post)
      .where(and(eq(post.id, d.crosspostOfId), eq(post.isDeleted, false)))
      .limit(1);
    if (!orig.length) return c.json({ error: "クロスポスト元が見つかりません" }, 404);
    crosspostOfId = d.crosspostOfId;
  }

  // 複数画像: 先頭をカバー(imageKey)にする
  const coverKey = d.imageKey ?? (d.imageKeys && d.imageKeys[0]) ?? null;

  const nowSec = Math.floor(Date.now() / 1000);
  // 予約公開: 未来の時刻のみ有効。過去/未指定は即時公開(null)。
  const publishAt = d.publishAt && d.publishAt > nowSec ? new Date(d.publishAt * 1000) : null;
  // 投票期限: poll かつ pollDays 指定時のみ。
  const pollExpiresAt =
    d.type === "poll" && d.pollDays ? new Date((nowSec + d.pollDays * 86400) * 1000) : null;

  const id = genId("post");
  await db.insert(post).values({
    id,
    communityId: cm[0].id,
    authorId: u.id,
    type: d.type,
    title: d.title,
    body: d.body ?? null,
    url: d.url ?? null,
    imageKey: coverKey,
    crosspostOfId,
    isNsfw: d.isNsfw ?? false,
    isSpoiler: d.isSpoiler ?? false,
    flairId,
    pollMultiple: d.type === "poll" ? (d.pollMultiple ?? false) : false,
    pollExpiresAt,
    publishAt,
    score: 1, // 作者の自動アップ投票相当
    commentCount: 0,
  });

  // 使い捨てチャット: ルーム作成（15分）＋限定公開なら許可ユーザーを登録
  if (d.type === "chat") {
    const roomId = genId("croom");
    const endsAt = new Date((nowSec + 15 * 60) * 1000);
    const allowedNames = [...new Set(d.chatAllowedUsernames ?? [])].filter((n) => n !== u.username);
    const restricted = allowedNames.length > 0;
    await db.insert(chatRoom).values({ id: roomId, postId: id, communityId: cm[0].id, endsAt, restricted });
    if (restricted) {
      // 指定ユーザーのうち当該グループのメンバーのみ許可。作者は常に許可。
      let allowIds: string[] = [];
      if (allowedNames.length) {
        const members = await db
          .select({ id: userTable.id })
          .from(userTable)
          .innerJoin(communityMember, eq(communityMember.userId, userTable.id))
          .where(and(eq(communityMember.communityId, cm[0].id), inArray(userTable.username, allowedNames)));
        allowIds = members.map((m) => m.id);
      }
      for (const uid of [...new Set([u.id, ...allowIds])]) {
        await db.insert(chatAllow).values({ id: genId("callow"), roomId, userId: uid }).onConflictDoNothing();
      }
    }
  }

  // 投票の選択肢
  if (d.type === "poll" && d.pollOptions) {
    for (let i = 0; i < d.pollOptions.length; i++) {
      await db.insert(pollOption).values({ id: genId("popt"), postId: id, text: d.pollOptions[i], position: i });
    }
  }
  // 複数画像
  if (d.imageKeys && d.imageKeys.length) {
    for (let i = 0; i < d.imageKeys.length; i++) {
      await db.insert(postImage).values({ id: genId("pimg"), postId: id, imageKey: d.imageKeys[i], position: i });
    }
  }
  // 作者の自動アップ投票を記録（二重投票防止のため vote 行も作る）
  await db.insert(vote).values({
    id: genId("vote"),
    userId: u.id,
    targetType: "post",
    targetId: id,
    value: 1,
  });

  // 本文・タイトル中の @メンションに通知（レスポンスをブロックしない）
  const mentionTask = notifyMentions(c, {
    body: `${d.title} ${d.body ?? ""}`,
    actorId: u.id,
    actorName: u.username,
    postId: id,
    targetType: "post",
    targetId: id,
    excerpt: d.title.slice(0, 140),
    url: `/g/${d.communitySlug}/${id}`,
  }).catch(() => {});
  if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(mentionTask);
  else await mentionTask;

  const created = await loadPost(db, id);
  return c.json({ post: created }, 201);
});

// 投稿詳細
app.get("/:id", async (c) => {
  const db = c.get("db");
  const id = c.req.param("id");
  // 非公開グループの投稿はメンバー / 作者本人のみ可視
  const viewer = c.get("user");
  const memberIds = await getViewerCommunityIds(db, viewer?.id ?? null);
  const rows = await queryPosts(
    db,
    and(eq(post.id, id), postVisibilityCond(viewer?.id ?? null, memberIds)),
    desc(post.createdAt),
    1,
    0,
  );
  const p = rows[0];
  if (!p || p.isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  const [withVote] = await attachUserVotes(c, db, [p]);
  return c.json({ post: withVote });
});

// 投稿編集（作者のみ）
app.patch("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(post).where(eq(post.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  if (rows[0].authorId !== u.id) return c.json({ error: "編集権限がありません" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const parsed = updatePostSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);

  // 旧版を編集履歴として保存（本文/タイトルが変わるとき）
  if (parsed.data.title !== undefined || parsed.data.body !== undefined) {
    await db.insert(postRevision).values({
      id: genId("prev"),
      postId: id,
      title: rows[0].title,
      body: rows[0].body,
    });
  }

  // マスアサインメント防止: 許可フィールドのみ明示的に反映（schema拡張時の権限昇格を防ぐ）
  const patch: Record<string, unknown> = { updatedAt: new Date(), editedAt: new Date() };
  if (parsed.data.title !== undefined) patch.title = parsed.data.title;
  if (parsed.data.body !== undefined) patch.body = parsed.data.body;
  if (parsed.data.isNsfw !== undefined) patch.isNsfw = parsed.data.isNsfw;
  if (parsed.data.isSpoiler !== undefined) patch.isSpoiler = parsed.data.isSpoiler;
  await db.update(post).set(patch).where(eq(post.id, id));
  const updated = await loadPost(db, id);
  return c.json({ post: updated });
});

// 投稿の編集履歴
app.get("/:id/revisions", async (c) => {
  const db = c.get("db");
  const id = c.req.param("id");
  // 非公開グループの投稿履歴は、メンバー/作者以外に漏らさない
  if (!(await canViewPost(db, id, c.get("user")?.id ?? null))) {
    return c.json({ error: "投稿が見つかりません" }, 404);
  }
  const rows = await db
    .select({ id: postRevision.id, title: postRevision.title, body: postRevision.body, editedAt: postRevision.editedAt })
    .from(postRevision)
    .where(eq(postRevision.postId, id))
    .orderBy(desc(postRevision.editedAt));
  return c.json({ revisions: rows });
});

// 投稿削除（作者 or モデレーター）。論理削除。
app.delete("/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db.select().from(post).where(eq(post.id, id)).limit(1);
  if (!rows.length || rows[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);

  const p = rows[0];
  const allowed = p.authorId === u.id || (await isModerator(db, p.communityId, u.id));
  if (!allowed) return c.json({ error: "削除権限がありません" }, 403);

  await db.update(post).set({ isDeleted: true }).where(eq(post.id, id));
  // 作者カルマから、この投稿が他者投票で得た分を戻す（初期の自己アップ投票分 1 は除く）
  const karmaDelta = p.score - 1;
  if (karmaDelta !== 0) {
    await db
      .update(userTable)
      .set({ postKarma: sql`${userTable.postKarma} - ${karmaDelta}` })
      .where(eq(userTable.id, p.authorId));
  }
  // モデレーターによる削除はログに残す
  if (p.authorId !== u.id) {
    await logMod(db, { communityId: p.communityId, modId: u.id, action: "remove_post", targetType: "post", targetId: id });
  }
  return c.json({ ok: true });
});

// 投稿のロック切り替え（モデレーターのみ）
app.post("/:id/lock", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db
    .select({ id: post.id, communityId: post.communityId, isLocked: post.isLocked })
    .from(post)
    .where(eq(post.id, id))
    .limit(1);
  if (!rows.length) return c.json({ error: "投稿が見つかりません" }, 404);
  if (!(await isModerator(db, rows[0].communityId, u.id))) return c.json({ error: "権限がありません" }, 403);
  const next = !rows[0].isLocked;
  await db.update(post).set({ isLocked: next }).where(eq(post.id, id));
  await logMod(db, { communityId: rows[0].communityId, modId: u.id, action: next ? "lock" : "unlock", targetType: "post", targetId: id });
  return c.json({ ok: true, isLocked: next });
});

// 投稿の固定切り替え（モデレーターのみ）
app.post("/:id/pin", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const rows = await db
    .select({ id: post.id, communityId: post.communityId, isPinned: post.isPinned })
    .from(post)
    .where(eq(post.id, id))
    .limit(1);
  if (!rows.length) return c.json({ error: "投稿が見つかりません" }, 404);
  if (!(await isModerator(db, rows[0].communityId, u.id))) return c.json({ error: "権限がありません" }, 403);
  const next = !rows[0].isPinned;
  await db.update(post).set({ isPinned: next }).where(eq(post.id, id));
  await logMod(db, { communityId: rows[0].communityId, modId: u.id, action: next ? "pin" : "unpin", targetType: "post", targetId: id });
  return c.json({ ok: true, isPinned: next });
});

// 投票(poll)の現在の集計を取得（リアルタイム更新用）
app.get("/:id/poll", async (c) => {
  const db = c.get("db");
  const id = c.req.param("id");
  const u = c.get("user");
  // 非公開グループの投票結果は、メンバー/作者以外に漏らさない
  if (!(await canViewPost(db, id, u?.id ?? null))) {
    return c.json({ error: "投稿が見つかりません" }, 404);
  }
  const [options, voted] = await Promise.all([
    db
      .select({ id: pollOption.id, text: pollOption.text, voteCount: pollOption.voteCount })
      .from(pollOption)
      .where(eq(pollOption.postId, id))
      .orderBy(asc(pollOption.position)),
    u
      ? db.select({ optionId: pollVote.optionId }).from(pollVote).where(and(eq(pollVote.postId, id), eq(pollVote.userId, u.id)))
      : Promise.resolve([] as { optionId: string }[]),
  ]);
  return c.json({ options, votedOptionIds: voted.map((v) => v.optionId) });
});

// 投票(poll)に投票する。単一選択=1票、複数選択=トグル。期限切れは不可。
app.post("/:id/pollvote", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const optionId = typeof body?.optionId === "string" ? body.optionId : "";
  if (!optionId) return c.json({ error: "選択肢が不正です" }, 400);

  // 投票の設定（複数選択可 / 締切）を取得
  const prow = await db
    .select({ pollMultiple: post.pollMultiple, pollExpiresAt: post.pollExpiresAt, isDeleted: post.isDeleted })
    .from(post)
    .where(eq(post.id, id))
    .limit(1);
  if (!prow.length || prow[0].isDeleted) return c.json({ error: "投稿が見つかりません" }, 404);
  if (prow[0].pollExpiresAt && prow[0].pollExpiresAt.getTime() <= Date.now()) {
    return c.json({ error: "投票は締め切られました" }, 403);
  }

  // 選択肢が当該投稿のものか
  const opt = await db
    .select({ id: pollOption.id })
    .from(pollOption)
    .where(and(eq(pollOption.id, optionId), eq(pollOption.postId, id)))
    .limit(1);
  if (!opt.length) return c.json({ error: "選択肢が見つかりません" }, 404);

  const mine = await db
    .select({ id: pollVote.id, optionId: pollVote.optionId })
    .from(pollVote)
    .where(and(eq(pollVote.postId, id), eq(pollVote.userId, u.id)));

  if (prow[0].pollMultiple) {
    // トグル: 既に同じ選択肢に入れていれば取り消し、なければ追加
    const existing = mine.find((m) => m.optionId === optionId);
    if (existing) {
      await db.delete(pollVote).where(eq(pollVote.id, existing.id));
      await db.update(pollOption).set({ voteCount: sql`max(${pollOption.voteCount} - 1, 0)` }).where(eq(pollOption.id, optionId));
    } else {
      const ins = await db
        .insert(pollVote)
        .values({ id: genId("pvote"), postId: id, optionId, userId: u.id })
        .onConflictDoNothing()
        .returning({ id: pollVote.id });
      if (ins.length) await db.update(pollOption).set({ voteCount: sql`${pollOption.voteCount} + 1` }).where(eq(pollOption.id, optionId));
    }
  } else {
    // 単一選択: 投票し直し可。同じ選択肢をもう一度押したら取り消し、別を押したら変更。
    const current = mine[0];
    if (current && current.optionId === optionId) {
      await db.delete(pollVote).where(eq(pollVote.id, current.id));
      await db.update(pollOption).set({ voteCount: sql`max(${pollOption.voteCount} - 1, 0)` }).where(eq(pollOption.id, optionId));
    } else {
      if (current) {
        await db.delete(pollVote).where(eq(pollVote.id, current.id));
        await db.update(pollOption).set({ voteCount: sql`max(${pollOption.voteCount} - 1, 0)` }).where(eq(pollOption.id, current.optionId));
      }
      const ins = await db
        .insert(pollVote)
        .values({ id: genId("pvote"), postId: id, optionId, userId: u.id })
        .onConflictDoNothing()
        .returning({ id: pollVote.id });
      if (ins.length) await db.update(pollOption).set({ voteCount: sql`${pollOption.voteCount} + 1` }).where(eq(pollOption.id, optionId));
    }
  }

  const [options, voted] = await Promise.all([
    db
      .select({ id: pollOption.id, text: pollOption.text, voteCount: pollOption.voteCount })
      .from(pollOption)
      .where(eq(pollOption.postId, id))
      .orderBy(asc(pollOption.position)),
    db.select({ optionId: pollVote.optionId }).from(pollVote).where(and(eq(pollVote.postId, id), eq(pollVote.userId, u.id))),
  ]);
  return c.json({ ok: true, options, votedOptionIds: voted.map((v) => v.optionId) });
});

// 投稿の非表示トグル（自分のフィードから隠す）
app.post("/:id/hide", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const id = c.req.param("id");
  const existing = await db
    .select({ id: postHide.id })
    .from(postHide)
    .where(and(eq(postHide.userId, u.id), eq(postHide.postId, id)))
    .limit(1);
  if (existing.length) {
    await db.delete(postHide).where(eq(postHide.id, existing[0].id));
    return c.json({ hidden: false });
  }
  await db.insert(postHide).values({ id: genId("hide"), userId: u.id, postId: id }).onConflictDoNothing();
  return c.json({ hidden: true });
});

// コメントサブルーターをマウント（/:id/comments）
app.route("/:id/comments", commentsRouter);

// ───────────── ヘルパー ─────────────

async function queryPosts(db: AppEnv["Variables"]["db"], where: any, order: any, limit: number, offset: number) {
  return db
    .select({
      id: post.id,
      communityId: post.communityId,
      authorId: post.authorId,
      type: post.type,
      title: post.title,
      body: post.body,
      url: post.url,
      imageKey: post.imageKey,
      score: post.score,
      commentCount: post.commentCount,
      isDeleted: post.isDeleted,
      isNsfw: post.isNsfw,
      isSpoiler: post.isSpoiler,
      isLocked: post.isLocked,
      isPinned: post.isPinned,
      editedAt: post.editedAt,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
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

async function loadPost(db: AppEnv["Variables"]["db"], id: string) {
  const rows = await queryPosts(db, eq(post.id, id), desc(post.createdAt), 1, 0);
  return rows[0] ?? null;
}

// 現在ユーザーの投票状態を各投稿に付与する
async function attachUserVotes(
  c: any,
  db: AppEnv["Variables"]["db"],
  posts: any[],
) {
  const u = c.get("user");
  if (!u || posts.length === 0) {
    return posts.map((p) => ({ ...p, userVote: 0 }));
  }
  const ids = posts.map((p) => p.id);
  const votes = await db
    .select({ targetId: vote.targetId, value: vote.value })
    .from(vote)
    .where(
      and(
        eq(vote.userId, u.id),
        eq(vote.targetType, "post"),
        inArray(vote.targetId, ids),
      ),
    );
  const map = new Map(votes.map((v) => [v.targetId, v.value]));
  return posts.map((p) => ({ ...p, userVote: map.get(p.id) ?? 0 }));
}

export default app;
