import { useEffect, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import { api } from "../lib/client";
import Messenger from "./Messenger.tsx";

// ヘッダーのメッセージアイコン。未読件数をポーリングしてバッジ表示。
// PC では左下ポップアップを開閉、スマホでは専用ページへ遷移。
export default function MessagesNav({ active = false }: { active?: boolean }) {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return; // 非表示タブではポーリングしない（復帰時にfocusで更新）
      const { ok, data } = await api("/api/messages/unread-count");
      if (alive && ok) setCount(Number(data?.count ?? 0));
    };
    tick();
    const id = setInterval(tick, 30000);
    const onFocus = () => tick();
    // メッセンジャーで既読化されたら即座に未読数を取り直す（30秒ポーリング待ちを無くす）
    const onRead = () => tick();
    window.addEventListener("focus", onFocus);
    window.addEventListener("dm:read", onRead);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("dm:read", onRead);
    };
  }, []);

  function handleClick(e: Event) {
    // スマホは全画面の専用ページへ
    if (window.matchMedia("(max-width: 760px)").matches) {
      window.location.href = "/messages";
      return;
    }
    e.preventDefault();
    setOpen((o) => !o);
  }

  return (
    <>
      <button
        type="button"
        class={`nav-icon ${active || open ? "is-active" : ""}`}
        aria-label="メッセージ"
        title="メッセージ"
        onClick={handleClick}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
        </svg>
        {count > 0 && <span class="nav-icon__dot">{count > 9 ? "9+" : count}</span>}
      </button>
      {open &&
        createPortal(
          <Messenger variant="popup" initialUsername={null} onClose={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}
