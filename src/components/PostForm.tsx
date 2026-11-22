import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface CommunityOption {
  slug: string;
  title: string;
}

interface Props {
  communities: CommunityOption[];
  defaultSlug?: string;
}

export default function PostForm({ communities, defaultSlug }: Props) {
  const [type, setType] = useState<"text" | "link" | "image">("text");
  const [communitySlug, setCommunitySlug] = useState(defaultSlug ?? communities[0]?.slug ?? "");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [imageKey, setImageKey] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    const form = new FormData();
    form.append("file", file);
    const { ok, data } = await api("/api/upload", { method: "POST", body: form });
    setUploading(false);
    if (ok) setImageKey(data.key);
    else setError(data?.error ?? "アップロードに失敗しました");
  }

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const payload: any = { communitySlug, type, title };
    if (type === "text") payload.body = body;
    if (type === "link") payload.url = url;
    if (type === "image") payload.imageKey = imageKey;

    const { ok, data } = await api("/api/posts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setBusy(false);
    if (ok && data?.post) {
      window.location.href = `/g/${data.post.communitySlug}/${data.post.id}`;
    } else {
      setError(data?.error ?? "投稿に失敗しました");
    }
  }

  return (
    <form class="stack" onSubmit={submit}>
      <label>グループ</label>
      <select value={communitySlug} onChange={(e) => setCommunitySlug((e.target as HTMLSelectElement).value)}>
        {communities.map((c) => (
          <option value={c.slug}>g/{c.slug} — {c.title}</option>
        ))}
      </select>

      <label>種類</label>
      <div class="tabs">
        {(["text", "link", "image"] as const).map((t) => (
          <a
            href="#"
            class={type === t ? "active" : ""}
            onClick={(e) => {
              e.preventDefault();
              setType(t);
            }}
          >
            {t === "text" ? "テキスト" : t === "link" ? "リンク" : "画像"}
          </a>
        ))}
      </div>

      <label>タイトル</label>
      <input value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} required maxLength={300} />

      {type === "text" && (
        <>
          <label>本文 (Markdown可)</label>
          <textarea value={body} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} />
        </>
      )}
      {type === "link" && (
        <>
          <label>URL</label>
          <input type="url" value={url} onInput={(e) => setUrl((e.target as HTMLInputElement).value)} required />
        </>
      )}
      {type === "image" && (
        <>
          <label>画像</label>
          <input type="file" accept="image/*" onChange={handleFile} />
          {uploading && <span class="muted">アップロード中...</span>}
          {imageKey && <span class="muted">アップロード完了 ✓</span>}
        </>
      )}

      {error && <span class="error">{error}</span>}
      <div>
        <button class="btn btn--primary btn--sm" type="submit" disabled={busy || (type === "image" && !imageKey)}>
          {busy ? "投稿中..." : "投稿する"}
        </button>
      </div>
    </form>
  );
}
