import { Hono } from "hono";
import { eq, and, desc, sql } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import {
  user as userTable,
  post,
  comment,
  community,
  follow,
  block,
} from "../../db/schema";
import { genId } from "../../lib/utils";
import { z } from "zod";
import { usernameSchema } from "../../lib/validation";

// /api/users
const app = new Hono<AppEnv>();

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
    await db.insert(follow).values({
      id: genId("follow"),
      followerId: me.id,
      followingId: target.id,
    });
    await db
      .update(userTable)
      .set({ followingCount: sql`${userTable.followingCount} + 1` })
      .where(eq(userTable.id, me.id));
    await db
      .update(userTable)
      .set({ followerCount: sql`${userTable.followerCount} + 1` })
      .where(eq(userTable.id, target.id));
    following = true;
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
    });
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
