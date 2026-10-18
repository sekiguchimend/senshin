// KV ベースの素朴な固定窓レート制限。
// key ごとに windowSec 内の呼び出し回数を数え、limit を超えたら false を返す。
export async function rateLimit(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
): Promise<{ ok: boolean; remaining: number }> {
  const k = `rl:${key}`;
  const current = await kv.get(k);
  const count = current ? parseInt(current, 10) : 0;
  if (count >= limit) {
    return { ok: false, remaining: 0 };
  }
  // 窓の残り時間を維持できないが、簡易実装として毎回 windowSec で上書き
  await kv.put(k, String(count + 1), { expirationTtl: windowSec });
  return { ok: true, remaining: limit - count - 1 };
}
