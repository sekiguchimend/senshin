import { Hono } from "hono";
import { eq, and } from "drizzle-orm";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { pushSubscription } from "../../db/schema";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "../../lib/validation";
import { genId } from "../../lib/utils";
import { isAllowedPushEndpoint } from "../../lib/webpush";
import { rateLimit } from "../../lib/ratelimit";

// /api/push
const app = new Hono<AppEnv>();

// VAPID 公開鍵（非秘密）。Service Worker の pushsubscriptionchange で再購読する際に使う。
app.get("/vapid-key", (c) => c.json({ key: c.env.VAPID_PUBLIC_KEY ?? "" }));

// 購読を登録（同一 endpoint は upsert 相当）
app.post("/subscribe", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const rl = await rateLimit(c.env.KV, `pushsub:${u.id}`, 20, 3600);
  if (!rl.ok) return c.json({ error: "登録が多すぎます" }, 429);
  const parsed = pushSubscribeSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  const { endpoint, keys, oldEndpoint } = parsed.data;
  // SSRF 対策: 既知プッシュサービス宛のみ許可
  if (!isAllowedPushEndpoint(endpoint)) return c.json({ error: "対応していない通知先です" }, 400);

  // 購読ローテーション: 旧 endpoint の死に行を掃除（自分の行のみ）
  if (oldEndpoint && oldEndpoint !== endpoint) {
    await db
      .delete(pushSubscription)
      .where(and(eq(pushSubscription.endpoint, oldEndpoint), eq(pushSubscription.userId, u.id)));
  }

  const existing = await db
    .select({ id: pushSubscription.id })
    .from(pushSubscription)
    .where(eq(pushSubscription.endpoint, endpoint))
    .limit(1);

  if (existing.length) {
    await db
      .update(pushSubscription)
      .set({ userId: u.id, p256dh: keys.p256dh, auth: keys.auth })
      .where(eq(pushSubscription.id, existing[0].id));
  } else {
    await db.insert(pushSubscription).values({
      id: genId("psub"),
      userId: u.id,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: c.req.header("user-agent") ?? null,
    });
  }
  return c.json({ ok: true });
});

// 購読を解除
app.post("/unsubscribe", requireAuth, async (c) => {
  const db = c.get("db");
  const u = c.get("user")!;
  const parsed = pushUnsubscribeSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "入力が不正です" }, 400);
  await db
    .delete(pushSubscription)
    .where(
      and(
        eq(pushSubscription.endpoint, parsed.data.endpoint),
        eq(pushSubscription.userId, u.id),
      ),
    );
  return c.json({ ok: true });
});

export default app;
