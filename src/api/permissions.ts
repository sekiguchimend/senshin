import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { DB } from "../db";
import { communityMember, user as userTable, ban, modLog } from "../db/schema";
import { genId } from "../lib/utils";

// 指定ユーザーがそのグループのモデレーターかどうか（サイト管理者も true）
export async function isModerator(
  db: DB,
  communityId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({ role: communityMember.role })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, communityId), eq(communityMember.userId, userId)))
    .limit(1);
  if (rows[0]?.role === "moderator") return true;
  // サイト管理者はどのグループでもモデレーター権限を持つ
  const admin = await db
    .select({ isAdmin: userTable.isAdmin })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return !!admin[0]?.isAdmin;
}

// 指定ユーザーがそのグループで現在BANされているか（until が未来 or 無期限）
export async function isBanned(db: DB, communityId: string, userId: string): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .select({ id: ban.id })
    .from(ban)
    .where(
      and(
        eq(ban.communityId, communityId),
        eq(ban.userId, userId),
        or(isNull(ban.until), gt(ban.until, now)),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

// モデレーションログを記録する
export async function logMod(
  db: DB,
  entry: {
    communityId: string;
    modId: string;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    detail?: string | null;
  },
): Promise<void> {
  await db.insert(modLog).values({
    id: genId("mlog"),
    communityId: entry.communityId,
    modId: entry.modId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    detail: entry.detail ?? null,
  });
}
