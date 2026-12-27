// Cloudflare ネイティブ Rate Limiting の薄いラッパ（IP単位の全体上限用）。
// KV と違い原子的・安価（リクエストごとのKV読み書きが不要）。
// バインディング未設定／エラー時は true（通す＝fail-open）。インフラ障害で
// 正規ユーザーを締め出さないため。戻り値 false = 上限超過（429にすべき）。
export async function edgeLimit(
  limiter: { limit(o: { key: string }): Promise<{ success: boolean }> } | undefined,
  key: string,
): Promise<boolean> {
  if (!limiter?.limit) return true;
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return true;
  }
}

// KV ベースの素朴な固定窓レート制限。
// key ごとに windowSec 内の呼び出し回数を数え、limit を超えたら false を返す。
export async function rateLimit(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
): Promise<{ ok: boolean; remaining: number }> {
  const k = `rl:${key}`;
  const now = Math.floor(Date.now() / 1000);
  try {
    const raw = await kv.get(k);
    let count = 0;
    let resetAt = now + windowSec;
    if (raw) {
      try {
        const o = JSON.parse(raw) as { count: number; resetAt: number };
        // 窓がまだ生きていれば引き継ぐ（毎回 TTL を延長しないよう resetAt を保持）
        if (o.resetAt > now) {
          count = o.count;
          resetAt = o.resetAt;
        }
      } catch {
        // 旧フォーマット（数値のみ）は新しい窓として扱う
      }
    }
    if (count >= limit) {
      return { ok: false, remaining: 0 };
    }
    // Cloudflare KV の expirationTtl は最小60秒。窓の残りが60秒未満でも60で下限化する
    // （正しさは保存した resetAt で担保されるため、キーが少し長生きしても問題ない）。
    const ttl = Math.max(60, resetAt - now);
    await kv.put(k, JSON.stringify({ count: count + 1, resetAt }), { expirationTtl: ttl });
    return { ok: true, remaining: limit - count - 1 };
  } catch {
    // KV 障害・1日の書き込み/読み取り上限超過などで get/put が例外を投げても、
    // サイト全体を 500 で落とさないよう通す（fail-open）。edgeLimit と同じ方針。
    return { ok: true, remaining: limit };
  }
}
