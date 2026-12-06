import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Rev {
  id: string;
  title?: string | null;
  body: string | null;
  editedAt: string;
}

// 投稿/コメントの編集履歴。クリックで遅延読み込み。
export default function RevisionHistory({ kind, id }: { kind: "post" | "comment"; id: string }) {
  const [open, setOpen] = useState(false);
  const [revs, setRevs] = useState<Rev[] | null>(null);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && revs === null) {
      const path = kind === "post" ? `/api/posts/${id}/revisions` : `/api/comments/${id}/revisions`;
      const { ok, data } = await api<{ revisions: Rev[] }>(path);
      setRevs(ok ? data?.revisions ?? [] : []);
    }
  }

  return (
    <div class="revhist">
      <button type="button" class="revhist__btn" onClick={toggle}>編集履歴{open ? " ▲" : " ▼"}</button>
      {open && (
        <div class="revhist__list">
          {revs === null ? (
            <p class="muted">読み込み中…</p>
          ) : revs.length === 0 ? (
            <p class="muted">以前のバージョンはありません</p>
          ) : (
            revs.map((r) => (
              <div class="revhist__item" key={r.id}>
                <div class="revhist__time">{new Date(r.editedAt).toLocaleString()}</div>
                {r.title && <div class="revhist__title">{r.title}</div>}
                {r.body && <div class="revhist__body">{r.body}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
