// =====================================================================
// DM 本文の保存時暗号化（AES-256-GCM / Web Crypto。Cloudflare Workers で動作）。
//
// 設計方針（壊さない・移行不要）:
//  - シークレット DM_ENCRYPTION_KEY が未設定なら暗号化せず平文を返す（機能無効）。
//  - 暗号文は "enc:v1:" + base64(iv(12B) + ciphertext) 形式。
//  - 復号は接頭辞で判別し、接頭辞の無い値（＝既存の平文メッセージ）はそのまま返す。
//    → 有効化しても過去データの一括移行は不要。新規分のみ暗号化される。
//
// 注意: 鍵は Worker の env に存在するため、Worker 全体が侵害された場合は防げない。
// 本機能が守るのは「D1 のダンプ/バックアップ単体が流出した」ケース（DBのみの流出）。
// =====================================================================

const PREFIX = "enc:v1:";

// 導出鍵のキャッシュ。鍵はワーカー稼働中は不変なので、シークレットごとに一度だけ
// 導出して使い回す（スレッド取得時に数百メッセージを復号する際、毎回 SHA-256+import
// していたコストを除去する）。
const keyCache = new Map<string, Promise<CryptoKey>>();
function deriveKey(secret: string): Promise<CryptoKey> {
  let p = keyCache.get(secret);
  if (!p) {
    p = (async () => {
      // 任意長のシークレット文字列を SHA-256 で 256bit 鍵に正規化する。
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
      return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    })();
    keyCache.set(secret, p);
  }
  return p;
}

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 平文 → 暗号文。鍵未設定なら平文のまま返す（暗号化無効）。
export async function encryptText(secret: string | undefined | null, plain: string): Promise<string> {
  if (!secret) return plain;
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
  const ct = new Uint8Array(ctBuf);
  const packed = new Uint8Array(iv.length + ct.length);
  packed.set(iv, 0);
  packed.set(ct, iv.length);
  return PREFIX + b64encode(packed);
}

// 保存値 → 平文。接頭辞が無ければ平文（旧データ）としてそのまま返す。
export async function decryptText(secret: string | undefined | null, stored: string | null | undefined): Promise<string> {
  if (!stored) return "";
  if (!stored.startsWith(PREFIX)) return stored; // 平文（移行前データ）
  if (!secret) return "[復号できません]"; // 暗号文だが鍵が無い（鍵の消失/ローテーション事故）
  try {
    const packed = b64decode(stored.slice(PREFIX.length));
    const iv = packed.slice(0, 12);
    const ct = packed.slice(12);
    const key = await deriveKey(secret);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    return "[復号できません]";
  }
}
