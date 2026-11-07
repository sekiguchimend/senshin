import { and, eq } from "drizzle-orm";
import type { DB } from "../db";
import { communityMember } from "../db/schema";

// 指定ユーザーがそのグループのモデレーターかどうか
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
  return rows[0]?.role === "moderator";
}
