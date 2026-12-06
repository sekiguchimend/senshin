import { useEffect } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { X } from "lucide-preact";

interface Props {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ComponentChildren;
}

// 最終確認用の共通モーダル。ネイティブの confirm()/prompt() を置き換える。
// オーバーレイのクリック・Esc・✕ でキャンセル。
export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "確認",
  cancelLabel = "キャンセル",
  danger = false,
  busy = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
}: Props) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div class="cmodal" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div class="cmodal__box" role="dialog" aria-modal="true" aria-label={title}>
        <header class="cmodal__head">
          <span class="cmodal__title">{title}</span>
          <button type="button" class="cmodal__x" onClick={onCancel} aria-label="閉じる"><X size={20} /></button>
        </header>
        <div class="cmodal__body">
          {message && <p class="cmodal__msg">{message}</p>}
          {children}
        </div>
        <footer class="cmodal__foot">
          <button type="button" class="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button
            type="button"
            class={`btn btn--sm ${danger ? "btn--danger" : "btn--primary"}`}
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
          >
            {busy ? "処理中…" : confirmLabel}
          </button>
        </footer>
      </div>
    </div>
  );
}
