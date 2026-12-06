// VAPID 鍵ペア（P-256）を生成して base64url で出力する。
//   node scripts/gen-vapid.mjs
// 出力の VAPID_PUBLIC_KEY / PUBLIC_VAPID_PUBLIC_KEY は wrangler.toml [vars] に、
// VAPID_PRIVATE_KEY は .dev.vars（ローカル）/ `wrangler secret put VAPID_PRIVATE_KEY`（本番）に。
import { webcrypto as crypto } from "node:crypto";

const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const pubRaw = await crypto.subtle.exportKey("raw", keys.publicKey); // 65B 非圧縮
const jwk = await crypto.subtle.exportKey("jwk", keys.privateKey);

const publicKey = b64url(pubRaw);
const privateKey = jwk.d; // JWK の d は既に base64url

console.log("# ── wrangler.toml [vars] に設定 ──");
console.log(`VAPID_PUBLIC_KEY = "${publicKey}"`);
console.log(`PUBLIC_VAPID_PUBLIC_KEY = "${publicKey}"`);
console.log(`VAPID_SUBJECT = "mailto:admin@example.com"`);
console.log("");
console.log("# ── .dev.vars（ローカル）/ wrangler secret put（本番）──");
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
