import { useEffect, useState } from "preact/hooks";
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

export default function NotificationsList() {
  const [items, setItems] = useState<NotifItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  async function loadPage(p: number) {
    setLoading(true);
    const { ok, data } = await api<{ items: NotifItem[]; hasMore: boolean }>(
      `/api/notifications?page=${p}&limit=30`,
    );
    if (ok && data) {
      setItems((prev) => (p === 1 ? data.items : [...prev, ...data.items]));
      setHasMore(data.hasMore);
      setPage(p);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadPage(1).then(() => {
      // 既読化
      api("/api/notifications/read", { method: "POST", body: JSON.stringify({}) });
    });
  }, []);

  if (loading && items.length === 0) {
    return <div class="notif-page__empty">読み込み中…</div>;
  }
  if (items.length === 0) {
    return <div class="notif-page__empty">通知はまだありません</div>;
  }

  return (
    <div class="notif-page">
      {items.map((n) => (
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
      ))}
      {hasMore && (
        <button
          type="button"
          class="btn btn--outline btn--sm notif-page__more"
          disabled={loading}
          onClick={() => loadPage(page + 1)}
        >
          {loading ? "読み込み中…" : "もっと見る"}
        </button>
      )}
    </div>
  );
}
