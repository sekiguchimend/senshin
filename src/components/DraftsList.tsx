import { useEffect, useState } from "preact/hooks";
import { api } from "../lib/client";

interface Draft {
  id: string;
  type: string;
  title: string | null;
  communitySlug: string | null;
  updatedAt: string;
}

export default function DraftsList() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const { ok, data } = await api<{ drafts: Draft[] }>("/api/drafts");
    if (ok) setDrafts(data?.drafts ?? []);
    setLoaded(true);
  }
  useEffect(() => { load(); }, []);

  async function del(id: string) {
    setDrafts((d) => d.filter((x) => x.id !== id));
    await api(`/api/drafts/${id}`, { method: "DELETE" });
  }

  if (!loaded || drafts.length === 0) return null;

  return (
    <div class="draftslist">
      <div class="profile-label">下書き</div>
      {drafts.map((d) => (
        <div class="draftrow" key={d.id}>
          <a href={`/submit?draft=${d.id}`} class="draftrow__main">
            <span class="draftrow__title">{d.title || "（無題）"}</span>
            <span class="draftrow__meta">{d.communitySlug ? `g/${d.communitySlug} · ` : ""}{new Date(d.updatedAt).toLocaleDateString()}</span>
          </a>
          <button type="button" class="btn btn--ghost btn--sm" onClick={() => del(d.id)}>削除</button>
        </div>
      ))}
    </div>
  );
}
