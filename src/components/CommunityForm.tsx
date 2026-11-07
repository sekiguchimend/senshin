import { useState } from "preact/hooks";
import { api } from "../lib/client";

export default function CommunityForm() {
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { ok, data } = await api("/api/communities", {
      method: "POST",
      body: JSON.stringify({ slug, title, description: description || undefined }),
    });
    setBusy(false);
    if (ok) {
      window.location.href = `/g/${data.community.slug}`;
    } else {
      setError(data?.error ?? "作成に失敗しました");
    }
  }

  return (
    <form class="stack" onSubmit={submit}>
      <label>slug (URL: /g/...)</label>
      <input
        value={slug}
        onInput={(e) => setSlug((e.target as HTMLInputElement).value.toLowerCase())}
        placeholder="例: programming"
        required
        minLength={3}
        maxLength={30}
      />
      <label>タイトル</label>
      <input value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} required maxLength={100} />
      <label>説明 (任意)</label>
      <textarea
        value={description}
        onInput={(e) => setDescription((e.target as HTMLTextAreaElement).value)}
        maxLength={500}
      />
      {error && <span class="error">{error}</span>}
      <div>
        <button class="btn" type="submit" disabled={busy}>
          {busy ? "作成中..." : "グループを作成"}
        </button>
      </div>
    </form>
  );
}
