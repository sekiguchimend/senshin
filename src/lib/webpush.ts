// =====================================================================
// Web Push 送信（VAPID RFC8292 + 本文暗号化 RFC8291 aes128gcm）
// 依存追加なし・WebCrypto のみ。Cloudflare Workers で動作する。
//
// 必要な環境変数:
//   VAPID_PUBLIC_KEY   base64url の非圧縮公開鍵（65バイト、先頭0x04）
//   VAPID_PRIVATE_KEY  base64url の秘密鍵 d（32バイト）
//   VAPID_SUBJECT      "mailto:..." など
// =====================================================================

export interface WebPushSubscription {
  endpoint: string;
  p256dh: string; // base64url
  auth: string; // base64url
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
}

// ---- base64url <-> bytes ----
// WebCrypto/fetch は ArrayBuffer 裏付けの Uint8Array（BufferSource）を要求するため
// 各ヘルパーは Uint8Array<ArrayBuffer> を返す。
function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = (s + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function utf8(s: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(s));
}
function concat(...arrs: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrs) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

// 公開鍵(65B非圧縮)から x,y を取り出す
function xyFromPublic(pub: Uint8Array): { x: string; y: string } {
  return {
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
  };
}

// ---- VAPID JWT 署名 ----
async function importVapidSigningKey(publicKeyB64: string, privateKeyB64: string): Promise<CryptoKey> {
  const pub = b64urlToBytes(publicKeyB64);
  const { x, y } = xyFromPublic(pub);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: privateKeyB64.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"),
    x,
    y,
    ext: true,
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function buildVapidAuth(endpoint: string, env: CloudflareEnv): Promise<string> {
  const origin = new URL(endpoint).origin;
  const header = { typ: "JWT", alg: "ES256" };
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    aud: origin,
    exp: nowSec + 12 * 60 * 60,
    sub: env.VAPID_SUBJECT || "mailto:admin@example.com",
  };
  const signingInput =
    bytesToB64url(utf8(JSON.stringify(header))) + "." + bytesToB64url(utf8(JSON.stringify(payload)));
  const key = await importVapidSigningKey(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput));
  const jwt = signingInput + "." + bytesToB64url(new Uint8Array(sig));
  return `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`;
}

// ---- 本文暗号化（aes128gcm, RFC8291/RFC8188）----
async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function encryptPayload(
  sub: WebPushSubscription,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(sub.p256dh); // 65B
  const authSecret = b64urlToBytes(sub.auth); // 16B

  // サーバ側 ECDH 一時鍵
  const serverKeys = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey)); // 65B

  const uaPubKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaPubKey },
    serverKeys.privateKey,
    256,
  );
  const ecdhSecret = new Uint8Array(ecdhBits); // 32B

  // IKM = HKDF(salt=auth, ikm=ecdh, info="WebPush: info\0"||ua_pub||as_pub)
  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // メッセージ salt（16B ランダム）
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // レコード = plaintext || 0x02（最後のレコードの区切り）
  const record = concat(plaintext, new Uint8Array([0x02]));
  const cekKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cekKey, record),
  );

  // aes128gcm ヘッダ: salt(16) | rs(4) | idlen(1) | as_public(65)
  const rs = 4096;
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs, false); // big-endian
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concat(header, ciphertext);
}

export interface SendResult {
  ok: boolean;
  status: number;
  gone: boolean; // 404/410 = 購読失効（削除すべき）
}

// 1件の購読へ Web Push を送る。
export async function sendPush(
  env: CloudflareEnv,
  sub: WebPushSubscription,
  payload: PushPayload,
): Promise<SendResult> {
  // SSRF 対策: 既知プッシュサービス以外には送らない（失効扱いで購読を掃除）
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 0, gone: true };
  }
  const auth = await buildVapidAuth(sub.endpoint, env);
  const body = await encryptPayload(sub, utf8(JSON.stringify(payload)));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: auth,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "2419200",
    },
    body: body as BodyInit,
  });
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
}

// VAPID が設定済みか
export function isPushConfigured(env: CloudflareEnv): boolean {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

// 許可するプッシュサービスのホスト（サフィックス一致）。SSRF 対策で宛先を限定する。
const ALLOWED_PUSH_HOSTS = [
  "push.services.mozilla.com", // Firefox
  "fcm.googleapis.com", // Chrome/Android (FCM)
  "android.googleapis.com", // Chrome (旧GCM互換)
  "notify.windows.com", // Edge/WNS
  "push.apple.com", // Safari/iOS
  "push.microsoft.com", // Edge (一部)
  "web.push.apple.com", // Safari Web Push
];

// 購読 endpoint が https かつ既知プッシュサービス宛かを検証（内部IP等への SSRF を防ぐ）
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some((h) => host === h || host.endsWith("." + h));
}
