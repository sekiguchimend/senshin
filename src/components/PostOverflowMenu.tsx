import { useRef, useState } from "preact/hooks";
import { Link2, Repeat2, EyeOff, Flag, Lock, LockOpen, Pin, PinOff, Trash2 } from "lucide-preact";
import { api } from "../lib/client";
import ConfirmModal from "./ui/ConfirmModal";

interface Props {
  postId: string;
  permalink: string;
  loggedIn: boolean;
  // 詳細ページでのモデレーション/作者操作（一覧では未指定=false）
  isMod?: boolean;
  isAuthor?: boolean;
  slug?: string;
  initialLocked?: boolean;
  initialPinned?: boolean;
}

const REASONS = ["スパム", "ハラスメント・いやがらせ", "不適切なコンテンツ", "その他"];

export default function PostOverflowMenu({
  postId,
  permalink,
  loggedIn,
  isMod = false,
  isAuthor = false,
  slug,
  initialLocked = false,
  initialPinned = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [done, setDone] = useState("");
  const [locked, setLocked] = useState(initialLocked);
  const [pinned, setPinned] = useState(initialPinned);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  function close() {
    setOpen(false);
    setReporting(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + permalink);
      setDone("リンクをコピーしました");
      setTimeout(() => setDone(""), 1500);
    } catch {}
    close();
  }

  async function hide() {
    const { ok, data } = await api<{ hidden: boolean }>(`/api/posts/${postId}/hide`, { method: "POST" });
    if (ok && data?.hidden) {
      const art = rootRef.current?.closest(".postcard") as HTMLElement | null;
      if (art) art.style.display = "none";
    }
    close();
  }

  async function report(r: string) {
    if (!r) return;
    setBusy(true);
    await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({ targetType: "post", targetId: postId, reason: r }),
    });
    setBusy(false);
    close();
    setDone("通報しました。ご協力ありがとうございます");
    setTimeout(() => setDone(""), 2000);
  }

  async function toggleLock() {
    setBusy(true);
    const { ok, data } = await api<{ isLocked: boolean }>(`/api/posts/${postId}/lock`, { method: "POST" });
    if (ok && data) setLocked(data.isLocked);
    setBusy(false);
    close();
  }
  async function togglePin() {
    setBusy(true);
    const { ok, data } = await api<{ isPinned: boolean }>(`/api/posts/${postId}/pin`, { method: "POST" });
    if (ok && data) setPinned(data.isPinned);
    setBusy(false);
    close();
  }
  async function remove() {
    setBusy(true);
    const { ok } = await api(`/api/posts/${postId}`, { method: "DELETE" });
    if (ok) window.location.href = slug ? `/g/${slug}` : "/";
    else {
      setBusy(false);
      setConfirmDel(false);
    }
  }

  return (
    <div class="ovmenu" ref={rootRef}>
      <button
        type="button"
        class="icon-btn"
        aria-label="投稿メニュー"
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div class="ovmenu__pop" role="menu">
          {!reporting ? (
            <>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={copy}><Link2 size={16} />リンクをコピー</button>
              {loggedIn && <a href={`/submit?crosspost=${postId}`} role="menuitem"><Repeat2 size={16} />クロスポスト</a>}
              {loggedIn && <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={hide}><EyeOff size={16} />非表示にする</button>}
              {loggedIn && !isAuthor && <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setReporting(true)}><Flag size={16} />通報する</button>}

              {isMod && (
                <>
                  <div class="ovmenu__sep" aria-hidden="true" />
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggleLock} disabled={busy}>
                    {locked ? <LockOpen size={16} /> : <Lock size={16} />}{locked ? "ロックを解除" : "ロックする"}
                  </button>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={togglePin} disabled={busy}>
                    {pinned ? <PinOff size={16} /> : <Pin size={16} />}{pinned ? "固定を解除" : "固定する"}
                  </button>
                </>
              )}
              {(isMod || isAuthor) && (
                <>
                  {!isMod && <div class="ovmenu__sep" aria-hidden="true" />}
                  <button type="button" class="ovmenu__danger" onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); setConfirmDel(true); }}>
                    <Trash2 size={16} />削除する
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <div class="ovmenu__head">通報の理由</div>
              {REASONS.map((r) => (
                <button type="button" key={r} onMouseDown={(e) => e.preventDefault()} onClick={() => report(r)}><Flag size={16} />{r}</button>
              ))}
            </>
          )}
        </div>
      )}
      {done && <span class="ovmenu__toast">{done}</span>}

      <ConfirmModal
        open={confirmDel}
        title="投稿を削除"
        message="この投稿を削除しますか？この操作は取り消せません。"
        confirmLabel="削除する"
        danger
        busy={busy}
        onConfirm={remove}
        onCancel={() => setConfirmDel(false)}
      />
    </div>
  );
}
