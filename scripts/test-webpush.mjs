// Web Push 暗号(RFC8291 aes128gcm)のラウンドトリップ検証。
// サーバ側で暗号化した本文を、受信者の秘密鍵で復号して元に戻せるか確認する。
//   node scripts/test-webpush.mjs
import { webcrypto as crypto } from "node:crypto";

const enc = new TextEncoder();
const utf8 = (s) => new Uint8Array(enc.encode(s));
const concat = (...a) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) { out.set(x, o); o += x.length; }
  return out;
};
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

// ---- 受信者(ブラウザ)の購読鍵を用意 ----
const uaKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeys.publicKey)); // 65B
const authSecret = crypto.getRandomValues(new Uint8Array(16));

// ---- サーバ側: 暗号化（webpush.ts と同じ手順）----
async function serverEncrypt(plaintext) {
  const serverKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));
  const uaPubKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, serverKeys.privateKey, 256));
  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const record = concat(plaintext, new Uint8Array([0x02]));
  const cekKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cekKey, record));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ct);
}

// ---- 受信者側: 復号 ----
async function receiverDecrypt(body) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const asPubKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asPubKey }, uaKeys.privateKey, 256));
  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const cekKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
  const rec = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, cekKey, ct));
  // 末尾の区切り(0x02)を除去
  let end = rec.length;
  while (end > 0 && rec[end - 1] === 0) end--;
  if (rec[end - 1] === 0x02) end--;
  return new TextDecoder().decode(rec.slice(0, end));
}

const msg = JSON.stringify({ title: "テスト通知", body: "これはラウンドトリップ検証です 🎉", url: "/notifications" });
const body = await serverEncrypt(utf8(msg));
const decoded = await receiverDecrypt(body);

if (decoded === msg) {
  console.log("✅ PASS: 暗号化→復号で元のペイロードに一致");
  console.log("   body bytes:", body.length);
} else {
  console.log("❌ FAIL");
  console.log("  expected:", msg);
  console.log("  got     :", decoded);
  process.exit(1);
}
