import { useState, useRef } from "preact/hooks";
import { Pencil, X, Camera, Loader2, Trash2, Plus, Globe, Lock } from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

interface Rule {
  id: string;
  title: string;
  description?: string | null;
}
interface Props {
  slug: string;
  title: string;
  description?: string | null;
  iconImage?: string | null;
  bannerImage?: string | null;
  visibility?: "public" | "private";
}

// グループ設定の編集（モデレーター専用）。アイコン・背景・タイトル・説明・公開範囲を更新。
export default function CommunityEdit({ slug, title, description = null, iconImage = null, bannerImage = null, visibility = "public" }: Props) {
  const [open, setOpen] = useState(false);
  const [ttl, setTtl] = useState(title);
  const [desc, setDesc] = useState(description ?? "");
  const [vis, setVis] = useState<"public" | "private">(visibility);
  const [icon, setIcon] = useState<string | null>(iconImage);
  const [banner, setBanner] = useState<string | null>(bannerImage);
  const [iconUploading, setIconUploading] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const iconRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  // ルール管理
  const [rules, setRules] = useState<Rule[]>([]);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [ruleBusy, setRuleBusy] = useState(false);

  // フレア管理
  const [flairs, setFlairs] = useState<{ id: string; name: string; color: string | null }[]>([]);
  const [newFlair, setNewFlair] = useState("");
  const [newFlairColor, setNewFlairColor] = useState("#5865F2");

  const initial = (ttl || slug || "?").trim().charAt(0) || "?";

  async function loadRules() {
    const { ok, data } = await api<{ rules: Rule[] }>(`/api/communities/${slug}/rules`);
    if (ok && data) setRules(data.rules);
  }
  async function loadFlairs() {
    const { ok, data } = await api<{ flairs: { id: string; name: string; color: string | null }[] }>(`/api/communities/${slug}/flairs`);
    if (ok && data) setFlairs(data.flairs);
  }

  function openModal() {
    setTtl(title); setDesc(description ?? ""); setVis(visibility); setIcon(iconImage); setBanner(bannerImage); setError("");
    setOpen(true);
    loadRules();
    loadFlairs();
  }

  async function addFlair() {
    const name = newFlair.trim();
    if (!name) return;
    const { ok, data } = await api<{ flair: { id: string; name: string; color: string | null } }>(`/api/communities/${slug}/flairs`, {
      method: "POST",
      body: JSON.stringify({ name, color: newFlairColor }),
    });
    if (ok && data?.flair) { setFlairs((f) => [...f, data.flair]); setNewFlair(""); }
  }
  async function deleteFlair(id: string) {
    setFlairs((f) => f.filter((x) => x.id !== id));
    await api(`/api/communities/${slug}/flairs/${id}`, { method: "DELETE" });
  }

  async function addRule() {
    const t = newTitle.trim();
    if (!t || ruleBusy) return;
    setRuleBusy(true);
    const { ok, data } = await api<{ rule: Rule }>(`/api/communities/${slug}/rules`, {
      method: "POST",
      body: JSON.stringify({ title: t, description: newDesc.trim() || null }),
    });
    setRuleBusy(false);
    if (ok && data?.rule) {
      setRules((r) => [...r, data.rule]);
      setNewTitle("");
      setNewDesc("");
    }
  }

  async function deleteRule(id: string) {
    setRules((r) => r.filter((x) => x.id !== id));
    await api(`/api/communities/${slug}/rules/${id}`, { method: "DELETE" });
  }

  async function upload(file: File): Promise<string | null> {
    const bad = checkImageFile(file);
    if (bad) { setError(bad); return null; }
    const form = new FormData();
    form.append("file", file);
    const { ok, data } = await api<{ url: string; error?: string }>("/api/upload", { method: "POST", body: form });
    if (ok && data?.url) return data.url;
    setError(data?.error ?? "画像のアップロードに失敗しました");
    return null;
  }

  async function onIconFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setError(""); setIconUploading(true);
    const url = await upload(file);
    setIconUploading(false);
    if (url) setIcon(url);
  }

  async function onBannerFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setError(""); setBannerUploading(true);
    const url = await upload(file);
    setBannerUploading(false);
    if (url) setBanner(url);
  }

  async function save() {
    if (saving) return;
    const t = ttl.trim();
    if (!t) { setError("タイトルを入力してください"); return; }
    setSaving(true); setError("");
    const { ok, data } = await api<{ community?: unknown; error?: string }>(`/api/communities/${slug}`, {
      method: "PATCH",
      body: JSON.stringify({ title: t, description: desc.trim() || null, iconImage: icon, bannerImage: banner, visibility: vis }),
    });
    setSaving(false);
    if (ok) window.location.reload();
    else setError(data?.error ?? "保存に失敗しました");
  }

  return (
    <>
      <button type="button" class="btn btn--outline btn--sm" onClick={openModal}>
        <Pencil size={15} /> 編集
      </button>

      {open && (
        <div class="pedit" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div class="pedit__box" role="dialog" aria-label="グループを編集">
            <header class="pedit__head">
              <span class="pedit__title">グループを編集</span>
              <button type="button" class="pedit__x" onClick={() => setOpen(false)} aria-label="閉じる"><X size={20} /></button>
            </header>

            <div class="pedit__body">
              <div class="pedit__cover" style={banner ? `background-image:url(${banner})` : ""}>
                <button type="button" class="pedit__coverbtn" onClick={() => bannerRef.current?.click()} aria-label="背景画像を変更">
                  {bannerUploading ? <Loader2 size={16} class="pedit__spin" /> : <Camera size={16} />}
                  <span>背景画像</span>
                </button>
                <input ref={bannerRef} type="file" accept="image/*" onChange={onBannerFile} hidden />
              </div>

              <div class="pedit__avatar pedit__avatar--oncover">
                <span class="avatar avatar--square" style="width:84px;height:84px;font-size:32px">
                  {icon ? <img src={icon} alt="" /> : <span aria-hidden="true">{initial}</span>}
                </span>
                <button type="button" class="pedit__avabtn" onClick={() => iconRef.current?.click()} aria-label="アイコンを変更">
                  {iconUploading ? <Loader2 size={16} class="pedit__spin" /> : <Camera size={16} />}
                </button>
                <input ref={iconRef} type="file" accept="image/*" onChange={onIconFile} hidden />
              </div>

              <label class="pedit__field">
                <span>タイトル</span>
                <input class="pedit__input" value={ttl} maxLength={100} onInput={(e) => setTtl((e.target as HTMLInputElement).value)} />
              </label>
              <label class="pedit__field">
                <span>説明</span>
                <textarea class="pedit__input pedit__textarea" value={desc} maxLength={500}
                          onInput={(e) => setDesc((e.target as HTMLTextAreaElement).value)} placeholder="グループの説明（任意）" />
              </label>

              <div class="pedit__field">
                <span>公開範囲</span>
                <div class="cedit-vis">
                  <button type="button" class={`cedit-visopt${vis === "public" ? " is-active" : ""}`} onClick={() => setVis("public")} aria-pressed={vis === "public"}>
                    <Globe size={15} /> 公開
                  </button>
                  <button type="button" class={`cedit-visopt${vis === "private" ? " is-active" : ""}`} onClick={() => setVis("private")} aria-pressed={vis === "private"}>
                    <Lock size={15} /> メンバー限定
                  </button>
                </div>
              </div>

              <div class="pedit__field">
                <span>ルール</span>
                <div class="cedit-rules">
                  {rules.length === 0 && <p class="cedit-rules__empty">まだルールがありません</p>}
                  {rules.map((r, i) => (
                    <div class="cedit-rule" key={r.id}>
                      <span class="cedit-rule__num">{i + 1}</span>
                      <span class="cedit-rule__main">
                        <span class="cedit-rule__title">{r.title}</span>
                        {r.description && <span class="cedit-rule__desc">{r.description}</span>}
                      </span>
                      <button type="button" class="cedit-rule__del" onClick={() => deleteRule(r.id)} aria-label="ルールを削除">
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                  <div class="cedit-rule__add">
                    <input
                      class="pedit__input"
                      placeholder="ルールのタイトル"
                      value={newTitle}
                      maxLength={100}
                      onInput={(e) => setNewTitle((e.target as HTMLInputElement).value)}
                    />
                    <textarea
                      class="pedit__input pedit__textarea"
                      placeholder="説明（任意）"
                      value={newDesc}
                      maxLength={500}
                      onInput={(e) => setNewDesc((e.target as HTMLTextAreaElement).value)}
                    />
                    <button type="button" class="btn btn--outline btn--sm" onClick={addRule} disabled={ruleBusy || !newTitle.trim()}>
                      <Plus size={15} /> ルールを追加
                    </button>
                  </div>
                </div>
              </div>

              <div class="pedit__field">
                <span>フレア</span>
                <div class="cedit-rules">
                  {flairs.length === 0 && <p class="cedit-rules__empty">まだフレアがありません</p>}
                  <div class="cedit-flairs">
                    {flairs.map((f) => (
                      <span class="cedit-flair" key={f.id} style={f.color ? `background:${f.color}22;color:${f.color}` : ""}>
                        {f.name}
                        <button type="button" onClick={() => deleteFlair(f.id)} aria-label="フレアを削除"><X size={12} /></button>
                      </span>
                    ))}
                  </div>
                  <div class="cedit-rule__add" style="flex-direction:row;align-items:center">
                    <input class="pedit__input" placeholder="フレア名" value={newFlair} maxLength={40}
                           onInput={(e) => setNewFlair((e.target as HTMLInputElement).value)} />
                    <input type="color" value={newFlairColor} onInput={(e) => setNewFlairColor((e.target as HTMLInputElement).value)} style="width:40px;height:38px;padding:2px;border:1px solid var(--border);border-radius:var(--r-sm)" />
                    <button type="button" class="btn btn--outline btn--sm" onClick={addFlair} disabled={!newFlair.trim()}>
                      <Plus size={15} /> 追加
                    </button>
                  </div>
                </div>
              </div>

              {error && <p class="error pedit__error">{error}</p>}
            </div>

            <footer class="pedit__foot">
              <button type="button" class="btn btn--ghost" onClick={() => setOpen(false)}>キャンセル</button>
              <button type="button" class="btn btn--primary" onClick={save} disabled={saving || iconUploading || bannerUploading}>
                {saving ? "保存中…" : "保存"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
