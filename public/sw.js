// senshin Service Worker — Web Push 受信と通知クリック遷移を担当。
/* global self, clients, fetch */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// 購読失効/ローテーション時にブラウザが発火。黙って再購読し直してサーバへ反映する。
// これが無いと一部ユーザーは時間経過で push が来なくなる（本物のSNSは必ず対応する）。
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const oldSub =
        event.oldSubscription || (await self.registration.pushManager.getSubscription());
      // 旧購読の applicationServerKey を再利用。取れなければサーバから VAPID 公開鍵を取得。
      let appServerKey = oldSub && oldSub.options && oldSub.options.applicationServerKey;
      if (!appServerKey) {
        try {
          const r = await fetch("/api/push/vapid-key");
          if (r.ok) {
            const j = await r.json();
            if (j && j.key) appServerKey = urlBase64ToUint8Array(j.key);
          }
        } catch {}
      }
      if (!appServerKey) return;
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
      const json = sub.toJSON();
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          keys: json.keys,
          oldEndpoint: oldSub ? oldSub.endpoint : undefined,
        }),
      }).catch(() => {});
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "通知", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "cluchii";
  const options = {
    body: data.body || "",
    icon: data.icon || "/favicon.png",
    badge: "/favicon.png",
    tag: data.tag || undefined,
    data: { url: data.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      // 既存タブがあれば focus して遷移、無ければ新規で開く
      for (const w of wins) {
        if ("focus" in w) {
          w.focus();
          if ("navigate" in w) w.navigate(url).catch(() => {});
          return;
        }
      }
      return clients.openWindow(url);
    }),
  );
});
