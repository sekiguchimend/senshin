// ブラウザ側の Web Push 登録ヘルパー。設定画面のトグルから呼ぶ。
import { api } from "./client";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

// Push が使えない具体的理由を返す（使えるなら null）。UI で分かりやすい案内を出すため。
export type PushBlockReason = "insecure" | "ios-pwa" | "unsupported" | null;
export function pushBlockReason(): PushBlockReason {
  if (typeof window === "undefined") return "unsupported";
  // http など安全でないコンテキストでは SW/Push API が無効
  if (window.isSecureContext === false) return "insecure";
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return null; // 使える
  }
  // iOS/iPadOS は Safari タブでは API 自体が無い。ホーム画面追加の PWA でのみ有効。
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator as any).maxTouchPoints > 1);
  return isIOS ? "ios-pwa" : "unsupported";
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/sw.js");
  return existing ?? (await navigator.serviceWorker.register("/sw.js"));
}

// 現在この端末が購読済みか
export async function isSubscribed(): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    if (!reg) return false;
    const sub = await reg.pushManager.getSubscription();
    return !!sub;
  } catch {
    return false;
  }
}

// 現在の通知許可状態
export function permission(): NotificationPermission {
  return typeof Notification !== "undefined" ? Notification.permission : "default";
}

// 購読を開始（許可要求 → subscribe → サーバ登録）
export async function subscribePush(vapidPublicKey: string): Promise<{ ok: boolean; error?: string }> {
  if (!pushSupported()) return { ok: false, error: "この端末は通知に対応していません" };
  if (!vapidPublicKey) return { ok: false, error: "サーバーの通知設定が未完了です" };

  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: "通知が許可されませんでした" };

  const reg = await getRegistration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }
  const json = sub.toJSON();
  const { ok, data } = await api("/api/push/subscribe", {
    method: "POST",
    body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys }),
  });
  if (!ok) return { ok: false, error: (data as any)?.error ?? "登録に失敗しました" };
  try {
    localStorage.setItem("push-synced-endpoint", sub.endpoint);
  } catch {}
  return { ok: true };
}

// アプリ起動時の購読再同期。既に通知許可済みのユーザーだけが対象。
// - 許可済みなのに購読が無い（ローテーション/失効）なら黙って再購読する
// - サーバへの再登録は endpoint が前回と変わったときだけ（毎回 POST しない）
// 許可を得ていない状態で勝手に requestPermission は呼ばない（UXとブラウザ制約のため）。
export async function syncPushSubscription(vapidPublicKey: string): Promise<void> {
  if (!pushSupported() || !vapidPublicKey) return;
  if (Notification.permission !== "granted") return;
  try {
    const reg = await getRegistration();
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }
    const last = localStorage.getItem("push-synced-endpoint");
    if (last === sub.endpoint) return; // 変化なし → サーバへ再送しない
    const json = sub.toJSON();
    const { ok } = await api("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys, oldEndpoint: last ?? undefined }),
    });
    if (ok) localStorage.setItem("push-synced-endpoint", sub.endpoint);
  } catch {
    // best-effort（権限や対応状況で失敗しても無視）
  }
}

// 購読を解除（端末 + サーバ）
export async function unsubscribePush(): Promise<{ ok: boolean }> {
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      await api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) });
    }
    try {
      localStorage.removeItem("push-synced-endpoint");
    } catch {}
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
