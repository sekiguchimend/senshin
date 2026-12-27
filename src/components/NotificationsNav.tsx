import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../lib/client";

interface NotifItem {
  id: string;
  type: string;
  actorName: string | null;
  actorImage: string | null;
  excerpt: string | null;
  count?: number;
  isRead: boolean;
  createdAt: string;
  url: string;
}

function labelFor(type: string, actor: string, count = 1): string {
  switch (type) {
    case "comment_reply":
      return `@${actor} さんが返信しました`;
    case "post_reply":
      return `@${actor} さんがあなたの投稿にコメントしました`;
    case "mention":
      return `@${actor} さんがあなたにメンションしました`;
    case "follow":
      return `@${actor} さんがあなたをフォローしました`;
    case "message":
      return `@${actor} さんからメッセージ`;
    case "like":
      return count > 1
        ? `@${actor} さんと他${count - 1}人がいいねしました`
        : `@${actor} さんがいいねしました`;
    case "mod":
      return "モデレーターからの通知";
    default:
      return "通知";
  }
}

function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (!t) return "";
  const sec = Math.floor((Date.now() - t) / 1000);
  if (sec < 60) return `${Math.max(sec, 0)}秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}分前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}時間前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}日前`;
  return `${Math.floor(day / 30)}ヶ月前`;
}

export default function NotificationsNav({ active = false }: { active?: boolean }) {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotifItem[]>([]);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 未読件数ポーリング
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return; // 非表示タブではポーリングしない（復帰時にfocusで更新）
      const { ok, data } = await api("/api/notifications/unread-count");
      if (alive && ok) setCount(Number(data?.count ?? 0));
    };
    tick();
    const id = setInterval(tick, 30000);
    const onFocus = () => tick();
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // 外側クリックで閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  async function load() {
    setLoading(true);
    const { ok, data } = await api<{ items: NotifItem[] }>("/api/notifications?limit=20");
    if (ok) setItems(data?.items ?? []);
    setLoading(false);
    // 開いたら全既読に
    await api("/api/notifications/read", { method: "POST", body: JSON.stringify({}) });
    setCount(0);
  }

  function handleClick(e: Event) {
    if (window.matchMedia("(max-width: 760px)").matches) {
      window.location.href = "/notifications";
      return;
    }
    e.preventDefault();
    setOpen((o) => {
      if (!o) load();
      return !o;
    });
  }

  return (
    <div class="notif-nav" ref={rootRef}>
      <button
        type="button"
        class={`nav-icon ${active || open ? "is-active" : ""}`}
        aria-label="通知"
        title="通知"
        onClick={handleClick}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {count > 0 && <span class="nav-icon__dot">{count > 9 ? "9+" : count}</span>}
      </button>

      {open && (
        <div class="notif-pop" role="menu">
          <div class="notif-pop__head">
            <span>通知</span>
            <a href="/notifications" class="notif-pop__all">すべて見る</a>
          </div>
          <div class="notif-pop__list">
            {loading ? (
              <div class="notif-pop__empty">読み込み中…</div>
            ) : items.length === 0 ? (
              <div class="notif-pop__empty">通知はまだありません</div>
            ) : (
              items.map((n) => (
                <a href={n.url} key={n.id} class={`notif-item ${n.isRead ? "" : "is-unread"}`}>
                  <span class="notif-item__ava">
                    {n.actorImage ? (
                      <img src={n.actorImage} alt="" loading="lazy" />
                    ) : (
                      <span aria-hidden="true">{(n.actorName || "?").charAt(0)}</span>
                    )}
                  </span>
                  <span class="notif-item__body">
                    <span class="notif-item__text">{labelFor(n.type, n.actorName || "誰か", n.count ?? 1)}</span>
                    {n.excerpt && <span class="notif-item__excerpt">{n.excerpt}</span>}
                    <span class="notif-item__time">{relTime(n.createdAt)}</span>
                  </span>
                </a>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
