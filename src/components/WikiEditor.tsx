import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  slug: string;
  page: string;
  initialTitle: string;
  initialContent: string;
}

// モデレーター用の Wiki ページ編集。Markdown をそのまま保存。
export default function WikiEditor({ slug, page, initialTitle, initialContent }: Props) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setBusy(true); setErr("");
    const { ok, data } = await api(`/api/wiki/${slug}/${page}`, {
      method: "PUT",
      body: JSON.stringify({ title: title.trim(), content }),
    });
    setBusy(false);
    if (ok) location.reload();
    else setErr((data as any)?.error ?? "保存に失敗しました");
  }

  if (!editing) {
    return <button type="button" class="btn btn--outline btn--sm" onClick={() => setEditing(true)}>編集</button>;
  }

  return (
    <div class="wiki-editor">
      <label>タイトル</label>
      <input class="pedit__input" value={title} maxLength={150} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
      <label>内容（Markdown）</label>
      <textarea class="pedit__input" style="min-height:280px;font-family:monospace" value={content}
                onInput={(e) => setContent((e.target as HTMLTextAreaElement).value)} />
      {err && <p class="error">{err}</p>}
      <div class="wiki-editor__actions">
        <button type="button" class="btn btn--ghost btn--sm" onClick={() => setEditing(false)}>キャンセル</button>
        <button type="button" class="btn btn--primary btn--sm" disabled={busy || !title.trim()} onClick={save}>{busy ? "保存中…" : "保存"}</button>
      </div>
    </div>
  );
}
