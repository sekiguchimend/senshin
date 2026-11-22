import { useState, useRef } from "preact/hooks";
import { Pencil, X, Camera, Loader2 } from "lucide-preact";
import { api } from "../lib/client";

interface Props {
  slug: string;
  title: string;
  description?: string | null;
  iconImage?: string | null;
  bannerImage?: string | null;
}

// グループ設定の編集（モデレーター専用）。アイコン・背景・タイトル・説明を更新。
export default function CommunityEdit({ slug, title, description = null, iconImage = null, bannerImage = null }: Props) {
  const [open, setOpen] = useState(false);
  const [ttl, setTtl] = useState(title);
  const [desc, setDesc] = useState(description ?? "");
  const [icon, setIcon] = useState<string | null>(iconImage);
  const [banner, setBanner] = useState<string | null>(bannerImage);
  const [iconUploading, setIconUploading] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const iconRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const initial = (ttl || slug || "?").trim().charAt(0) || "?";

  function openModal() {
    setTtl(title); setDesc(description ?? ""); setIcon(iconImage); setBanner(bannerImage); setError("");
    setOpen(true);
  }

  async function upload(file: File): Promise<string | null> {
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
      body: JSON.stringify({ title: t, description: desc.trim() || null, iconImage: icon, bannerImage: banner }),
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
