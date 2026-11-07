import { useEffect, useState } from "preact/hooks";
import { api } from "../lib/client";

// ヘッダーのメッセージアイコン。未読件数を定期ポーリングしてバッジ表示。
export default function MessagesNav({ active = false }: { active?: boolean }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const { ok, data } = await api("/api/messages/unread-count");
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

  return (
    <a
      href="/messages"
      class={`nav-icon ${active ? "is-active" : ""}`}
      aria-label="メッセージ"
      title="メッセージ"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
      </svg>
      {count > 0 && <span class="nav-icon__dot">{count > 9 ? "9+" : count}</span>}
    </a>
  );
}
