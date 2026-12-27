import { Hono } from "hono";
import { eq, and, desc, sql, inArray, ne } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import {
  user as userTable,
  post,
  comment,
  community,
  communityMember,
  userAffinity,
  follow,
  block,
} from "../../db/schema";
import { genId } from "../../lib/utils";
import { z } from "zod";
import { usernameSchema, updateSettingsSchema } from "../../lib/validation";
import { notify } from "../../lib/notify";
import { rateLimit } from "../../lib/ratelimit";

// /api/users
const app = new Hono<AppEnv>();

// オンボーディング完了: フィードアルゴリズムの2つの個人化信号をまとめてブートストラップする。
//   ① 興味グループに参加 + user_affinity をシード（ランキング個人化の初期値）
//   ② おすすめユーザーをフォロー（フォロー・ブーストの初期値）
// どちらも空（スキップ）でも完了扱いにして再誘導を止める。
const ONBOARD_AFFINITY = 4; // 参加グループに与える初期の興味重み
app.post("/me/onboarding", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const body = await c.req.json().catch(() => ({}));
  const ids = Array.isArray(body?.communityIds)
    ? (body.communityIds as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 30)
    : [];
  const follows = Array.isArray(body?.followUsernames)
    ? (body.followUsernames as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 30)
    : [];

  // ① 興味グループ参加 + 親和性シード
  if (ids.length) {
    const comms = await db
      .select({ id: community.id })
      .from(community)
      .where(and(inArray(community.id, ids), eq(community.visibility, "public")));
    for (const cm of comms) {
      const inserted = await db
        .insert(communityMember)
        .values({ id: genId("mbr"), communityId: cm.id, userId: me.id, role: "member" })
        .onConflictDoNothing()
        .returning({ id: communityMember.id });
      if (inserted.length) {
        await db.update(community).set({ memberCount: sql`${community.memberCount} + 1` }).where(eq(community.id, cm.id));
      }
      // ランキング個人化の初期信号（反応を待たずに「このグループに興味あり」を効かせる）
      await db
        .insert(userAffinity)
        .values({ userId: me.id, communityId: cm.id, weight: ONBOARD_AFFINITY })
        .onConflictDoUpdate({
          target: [userAffinity.userId, userAffinity.communityId],
          set: { weight: sql`max(${userAffinity.weight}, ${ONBOARD_AFFINITY})`, updatedAt: new Date() },
        });
    }
  }

  // ② おすすめユーザーをフォロー（自分は除外・公開ユーザーのみ）
  if (follows.length) {
    const targets = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(and(inArray(userTable.username, follows), ne(userTable.id, me.id)));
    for (const t of targets) {
      const ins = await db
        .insert(follow)
        .values({ id: genId("follow"), followerId: me.id, followingId: t.id })
        .onConflictDoNothing()
        .returning({ id: follow.id });
      if (ins.length) {
        await db.update(userTable).set({ followingCount: sql`${userTable.followingCount} + 1` }).where(eq(userTable.id, me.id));
        await db.update(userTable).set({ followerCount: sql`${userTable.followerCount} + 1` }).where(eq(userTable.id, t.id));
      }
    }
  }

  // 完了を記録（スキップでも）
  await db.update(userTable).set({ onboardedAt: new Date() }).where(eq(userTable.id, me.id));
  return c.json({ ok: true, joined: ids.length, followed: follows.length });
});

// プロフィール更新スキーマ（部分更新）
const updateMeSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  username: usernameSchema.optional(),
  bio: z.string().trim().max(300).optional().nullable(),
  image: z.string().trim().max(500).optional().nullable(),
  banner: z.string().trim().max(500).optional().nullable(),
});

// 自分のプロフィールを更新（名前 / ユーザー名 / bio / アイコン）
app.patch("/me", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const parsed = updateMeSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const d = parsed.data;

  const patch: Record<string, unknown> = {};
  if (d.name !== undefined) patch.name = d.name;
  if (d.bio !== undefined) patch.bio = d.bio || null;
  if (d.image !== undefined) patch.image = d.image || null;
  if (d.banner !== undefined) patch.bannerImage = d.banner || null;

  // ユーザー名は重複チェック（自分以外が使っていないか）
  if (d.username !== undefined && d.username !== me.username) {
    const taken = await db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.username, d.username))
      .limit(1);
    if (taken.length) return c.json({ error: "このユーザー名は使われています" }, 409);
    patch.username = d.username;
  }

  if (Object.keys(patch).length === 0) return c.json({ ok: true, username: me.username });

  (patch as any).updatedAt = new Date();
  await db.update(userTable).set(patch).where(eq(userTable.id, me.id));

  const updated = await db
    .select({ username: userTable.username, name: userTable.name, bio: userTable.bio, image: userTable.image })
    .from(userTable)
    .where(eq(userTable.id, me.id))
    .limit(1);
  return c.json({ ok: true, user: updated[0] });
});

// ユーザー設定（テーマ / NSFW / 通知プリファレンス）を更新
app.patch("/me/settings", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const parsed = updateSettingsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const d = parsed.data;

  const patch: Record<string, unknown> = {};
  for (const k of [
    "theme",
    "showNsfw",
    "notifyReplies",
    "notifyFollows",
    "notifyMentions",
    "notifyMessages",
    "notifyLikes",
  ] as const) {
    if (d[k] !== undefined) patch[k] = d[k];
  }
  if (Object.keys(patch).length === 0) return c.json({ ok: true });

  (patch as any).updatedAt = new Date();
  await db.update(userTable).set(patch).where(eq(userTable.id, me.id));

  const updated = await db
    .select({
      theme: userTable.theme,
      showNsfw: userTable.showNsfw,
      notifyReplies: userTable.notifyReplies,
      notifyFollows: userTable.notifyFollows,
      notifyMentions: userTable.notifyMentions,
      notifyMessages: userTable.notifyMessages,
      notifyLikes: userTable.notifyLikes,
    })
    .from(userTable)
    .where(eq(userTable.id, me.id))
    .limit(1);
  return c.json({ ok: true, settings: updated[0] });
});

// アカウント削除（本人のみ）。関連カウンタを整合させてから行を削除（cascade）する。
app.delete("/me", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;

  // 整合処理はすべて集合ベースの一括SQLで行う（投票数に比例したループを避け、
  // Cloudflare Workers の 1リクエスト1000サブリクエスト上限に当たらないようにする）。
  const uid = me.id;

  // 1) 自分の票ぶんだけ対象のスコアを戻す（投稿・コメント）
  await db.run(sql`UPDATE post SET score = score - COALESCE((SELECT value FROM vote WHERE vote.target_id = post.id AND vote.target_type = 'post' AND vote.user_id = ${uid}), 0) WHERE post.id IN (SELECT target_id FROM vote WHERE user_id = ${uid} AND target_type = 'post')`);
  await db.run(sql`UPDATE comment SET score = score - COALESCE((SELECT value FROM vote WHERE vote.target_id = comment.id AND vote.target_type = 'comment' AND vote.user_id = ${uid}), 0) WHERE comment.id IN (SELECT target_id FROM vote WHERE user_id = ${uid} AND target_type = 'comment')`);

  // 2) 自分の票が他者に与えたカルマを戻す（自分自身への票は除外）
  await db.run(sql`UPDATE "user" SET post_karma = post_karma - COALESCE((SELECT SUM(v.value) FROM vote v JOIN post p ON p.id = v.target_id WHERE v.user_id = ${uid} AND v.target_type = 'post' AND p.author_id = "user".id), 0) WHERE "user".id IN (SELECT p.author_id FROM vote v JOIN post p ON p.id = v.target_id WHERE v.user_id = ${uid} AND v.target_type = 'post' AND p.author_id != ${uid})`);
  await db.run(sql`UPDATE "user" SET comment_karma = comment_karma - COALESCE((SELECT SUM(v.value) FROM vote v JOIN comment cm ON cm.id = v.target_id WHERE v.user_id = ${uid} AND v.target_type = 'comment' AND cm.author_id = "user".id), 0) WHERE "user".id IN (SELECT cm.author_id FROM vote v JOIN comment cm ON cm.id = v.target_id WHERE v.user_id = ${uid} AND v.target_type = 'comment' AND cm.author_id != ${uid})`);

  // 3) フォロー関係のカウンタを戻す
  await db.run(sql`UPDATE "user" SET follower_count = max(follower_count - 1, 0) WHERE id IN (SELECT following_id FROM follow WHERE follower_id = ${uid})`);
  await db.run(sql`UPDATE "user" SET following_count = max(following_count - 1, 0) WHERE id IN (SELECT follower_id FROM follow WHERE following_id = ${uid})`);

  // 4) 参加グループの memberCount を戻す
  await db.run(sql`UPDATE community SET member_count = max(member_count - 1, 0) WHERE id IN (SELECT community_id FROM community_member WHERE user_id = ${uid})`);

  // 4.5) 他ユーザーが自分の投稿/コメントに付けた vote/saved/report/notification を掃除
  //      （自分の投稿/コメントは cascade で消えるが、これらは FK が無く孤立するため明示削除）
  await db.run(sql`DELETE FROM vote WHERE (target_type = 'post' AND target_id IN (SELECT id FROM post WHERE author_id = ${uid})) OR (target_type = 'comment' AND target_id IN (SELECT id FROM comment WHERE author_id = ${uid}))`);
  await db.run(sql`DELETE FROM saved WHERE (target_type = 'post' AND target_id IN (SELECT id FROM post WHERE author_id = ${uid})) OR (target_type = 'comment' AND target_id IN (SELECT id FROM comment WHERE author_id = ${uid}))`);
  await db.run(sql`DELETE FROM report WHERE (target_type = 'post' AND target_id IN (SELECT id FROM post WHERE author_id = ${uid})) OR (target_type = 'comment' AND target_id IN (SELECT id FROM comment WHERE author_id = ${uid}))`);
  await db.run(sql`DELETE FROM notification WHERE post_id IN (SELECT id FROM post WHERE author_id = ${uid})`);

  // 5) ユーザー行を削除（投稿/コメント/票/フォロー等は FK cascade で消える）
  await db.delete(userTable).where(eq(userTable.id, me.id));
  return c.json({ ok: true });
});

// 指定 username のユーザー行（id 含む）を取得するヘルパ
async function findByUsername(db: AppEnv["Variables"]["db"], username: string) {
  const rows = await db
    .select({ id: userTable.id, username: userTable.username })
    .from(userTable)
    .where(eq(userTable.username, username))
    .limit(1);
  return rows[0] ?? null;
}

// 自分がブロックしている相手一覧
app.get("/me/blocks", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rows = await db
    .select({
      username: userTable.username,
      name: userTable.name,
      image: userTable.image,
      createdAt: block.createdAt,
    })
    .from(block)
    .innerJoin(userTable, eq(block.blockedId, userTable.id))
    .where(eq(block.blockerId, me.id))
    .orderBy(desc(block.createdAt));
  return c.json({ blocks: rows });
});

// プロフィール（投稿・コメント一覧付き）
app.get("/:username", async (c) => {
  const db = c.get("db");
  const username = c.req.param("username");

  const rows = await db
    .select({
      id: userTable.id,
      username: userTable.username,
      name: userTable.name,
      bio: userTable.bio,
      image: userTable.image,
      followerCount: userTable.followerCount,
      followingCount: userTable.followingCount,
      createdAt: userTable.createdAt,
    })
    .from(userTable)
    .where(eq(userTable.username, username))
    .limit(1);
  if (!rows.length) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const u = rows[0];

  const posts = await db
    .select({
      id: post.id,
      title: post.title,
      score: post.score,
      commentCount: post.commentCount,
      createdAt: post.createdAt,
      communitySlug: community.slug,
    })
    .from(post)
    .innerJoin(community, eq(post.communityId, community.id))
    .where(and(eq(post.authorId, u.id), eq(post.isDeleted, false)))
    .orderBy(desc(post.createdAt))
    .limit(25);

  const comments = await db
    .select({
      id: comment.id,
      body: comment.body,
      score: comment.score,
      postId: comment.postId,
      createdAt: comment.createdAt,
    })
    .from(comment)
    .where(and(eq(comment.authorId, u.id), eq(comment.isDeleted, false)))
    .orderBy(desc(comment.createdAt))
    .limit(25);

  return c.json({ user: u, posts, comments });
});

// 自分と対象ユーザーの関係（フォロー/被フォロー/ブロック状態）
app.get("/:username/relation", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const target = await findByUsername(db, c.req.param("username"));
  if (!target) return c.json({ error: "ユーザーが見つかりません" }, 404);
  return c.json(await relationState(db, me.id, target.id));
});

// フォロワー一覧
app.get("/:username/followers", async (c) => {
  const db = c.get("db");
  const target = await findByUsername(db, c.req.param("username"));
  if (!target) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const rows = await db
    .select({
      username: userTable.username,
      name: userTable.name,
      image: userTable.image,
      bio: userTable.bio,
    })
    .from(follow)
    .innerJoin(userTable, eq(follow.followerId, userTable.id))
    .where(eq(follow.followingId, target.id))
    .orderBy(desc(follow.createdAt))
    .limit(100);
  return c.json({ users: rows });
});

// フォロー中一覧
app.get("/:username/following", async (c) => {
  const db = c.get("db");
  const target = await findByUsername(db, c.req.param("username"));
  if (!target) return c.json({ error: "ユーザーが見つかりません" }, 404);
  const rows = await db
    .select({
      username: userTable.username,
      name: userTable.name,
      image: userTable.image,
      bio: userTable.bio,
    })
    .from(follow)
    .innerJoin(userTable, eq(follow.followingId, userTable.id))
    .where(eq(follow.followerId, target.id))
    .orderBy(desc(follow.createdAt))
    .limit(100);
  return c.json({ users: rows });
});

// フォロー トグル
app.post("/:username/follow", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `follow:${me.id}`, 60, 60);
  if (!rl.ok) return c.json({ error: "操作が多すぎます" }, 429);
  const target = await findByUsername(db, c.req.param("username"));
  if (!target) return c.json({ error: "ユーザーが見つかりません" }, 404);
  if (target.id === me.id) return c.json({ error: "自分はフォローできません" }, 400);

  // どちらかがブロックしていればフォロー不可
  if (await isEitherBlocked(db, me.id, target.id)) {
    return c.json({ error: "この操作はできません" }, 403);
  }

  const existing = await db
    .select({ id: follow.id })
    .from(follow)
    .where(and(eq(follow.followerId, me.id), eq(follow.followingId, target.id)))
    .limit(1);

  let following: boolean;
  if (existing.length) {
    await db.delete(follow).where(eq(follow.id, existing[0].id));
    await db
      .update(userTable)
      .set({ followingCount: sql`max(${userTable.followingCount} - 1, 0)` })
      .where(eq(userTable.id, me.id));
    await db
      .update(userTable)
      .set({ followerCount: sql`max(${userTable.followerCount} - 1, 0)` })
      .where(eq(userTable.id, target.id));
    following = false;
  } else {
    // 競合時は no-op。実際に挿入された時だけカウンタを増やす（二重カウント防止）
    const inserted = await db
      .insert(follow)
      .values({
        id: genId("follow"),
        followerId: me.id,
        followingId: target.id,
      })
      .onConflictDoNothing()
      .returning({ id: follow.id });
    following = true;
    if (!inserted.length) {
      // すでにフォロー済み（競合）→ カウンタも通知も触らない
      const cntDup = await db
        .select({ followerCount: userTable.followerCount })
        .from(userTable)
        .where(eq(userTable.id, target.id))
        .limit(1);
      return c.json({ ok: true, following: true, followerCount: cntDup[0]?.followerCount ?? 0 });
    }
    await db
      .update(userTable)
      .set({ followingCount: sql`${userTable.followingCount} + 1` })
      .where(eq(userTable.id, me.id));
    await db
      .update(userTable)
      .set({ followerCount: sql`${userTable.followerCount} + 1` })
      .where(eq(userTable.id, target.id));
    // フォロー通知
    await notify(c, {
      recipientId: target.id,
      actorId: me.id,
      type: "follow",
      prefKey: "notifyFollows",
      push: {
        title: `@${me.username} さんがあなたをフォローしました`,
        body: "プロフィールを見る",
        url: `/u/${me.username}`,
        tag: `follow-${me.id}`,
      },
    });
  }

  const cnt = await db
    .select({ followerCount: userTable.followerCount })
    .from(userTable)
    .where(eq(userTable.id, target.id))
    .limit(1);
  return c.json({ ok: true, following, followerCount: cnt[0]?.followerCount ?? 0 });
});

// ブロック トグル（ブロック時は双方向のフォローを解除）
app.post("/:username/block", requireAuth, async (c) => {
  const db = c.get("db");
  const me = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `block:${me.id}`, 60, 60);
  if (!rl.ok) return c.json({ error: "操作が多すぎます" }, 429);
  const target = await findByUsername(db, c.req.param("username"));
  if (!target) return c.json({ error: "ユーザーが見つかりません" }, 404);
  if (target.id === me.id) return c.json({ error: "自分はブロックできません" }, 400);

  const existing = await db
    .select({ id: block.id })
    .from(block)
    .where(and(eq(block.blockerId, me.id), eq(block.blockedId, target.id)))
    .limit(1);

  let blocked: boolean;
  if (existing.length) {
    await db.delete(block).where(eq(block.id, existing[0].id));
    blocked = false;
  } else {
    await db.insert(block).values({
      id: genId("block"),
      blockerId: me.id,
      blockedId: target.id,
    }).onConflictDoNothing();
    // 双方向のフォローを解除し、カウントも調整
    await removeFollowPair(db, me.id, target.id);
    blocked = true;
  }
  return c.json({ ok: true, blocked });
});

export default app;

// ───────── ヘルパ ─────────

// 2者間でどちらかがブロックしていれば true
async function isEitherBlocked(
  db: AppEnv["Variables"]["db"],
  a: string,
  b: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: block.id })
    .from(block)
    .where(
      sql`(${block.blockerId} = ${a} AND ${block.blockedId} = ${b}) OR (${block.blockerId} = ${b} AND ${block.blockedId} = ${a})`,
    )
    .limit(1);
  return rows.length > 0;
}

// 関係状態を返す
async function relationState(db: AppEnv["Variables"]["db"], meId: string, targetId: string) {
  const [followingRows, followedRows, blockRows] = await Promise.all([
    db
      .select({ id: follow.id })
      .from(follow)
      .where(and(eq(follow.followerId, meId), eq(follow.followingId, targetId)))
      .limit(1),
    db
      .select({ id: follow.id })
      .from(follow)
      .where(and(eq(follow.followerId, targetId), eq(follow.followingId, meId)))
      .limit(1),
    db
      .select({ blockerId: block.blockerId })
      .from(block)
      .where(
        sql`(${block.blockerId} = ${meId} AND ${block.blockedId} = ${targetId}) OR (${block.blockerId} = ${targetId} AND ${block.blockedId} = ${meId})`,
      ),
  ]);
  const isBlocking = blockRows.some((r) => r.blockerId === meId);
  const isBlockedBy = blockRows.some((r) => r.blockerId === targetId);
  return {
    isFollowing: followingRows.length > 0,
    isFollowedBy: followedRows.length > 0,
    isBlocking,
    isBlockedBy,
    canMessage: !isBlocking && !isBlockedBy,
  };
}

// 2者間の双方向フォローを削除し、follower/following カウントを補正
async function removeFollowPair(db: AppEnv["Variables"]["db"], a: string, b: string) {
  const pairs = await db
    .select({ id: follow.id, followerId: follow.followerId, followingId: follow.followingId })
    .from(follow)
    .where(
      sql`(${follow.followerId} = ${a} AND ${follow.followingId} = ${b}) OR (${follow.followerId} = ${b} AND ${follow.followingId} = ${a})`,
    );
  for (const p of pairs) {
    await db.delete(follow).where(eq(follow.id, p.id));
    await db
      .update(userTable)
      .set({ followingCount: sql`max(${userTable.followingCount} - 1, 0)` })
      .where(eq(userTable.id, p.followerId));
    await db
      .update(userTable)
      .set({ followerCount: sql`max(${userTable.followerCount} - 1, 0)` })
      .where(eq(userTable.id, p.followingId));
  }
}

export { relationState, isEitherBlocked };
