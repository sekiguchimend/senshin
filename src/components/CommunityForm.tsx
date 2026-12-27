import { useState, useRef } from "preact/hooks";
import { Camera, Loader2, Globe, Lock } from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

export default function CommunityForm() {
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [icon, setIcon] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const iconRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const initial = (title || slug || "?").trim().charAt(0) || "?";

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
    setError("");
    setIconUploading(true);
    const url = await upload(file);
    setIconUploading(false);
    if (url) setIcon(url);
  }

  async function onBannerFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setError("");
    setBannerUploading(true);
    const url = await upload(file);
    setBannerUploading(false);
    if (url) setBanner(url);
  }

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { ok, data } = await api("/api/communities", {
      method: "POST",
      body: JSON.stringify({
        slug,
        title,
        description: description || undefined,
        iconImage: icon,
        bannerImage: banner,
        visibility,
      }),
    });
    setBusy(false);
    if (ok) {
      window.location.href = `/g/${data.community.slug}`;
    } else {
      setError(data?.error ?? "作成に失敗しました");
    }
  }

  return (
    <form class="stack cform" onSubmit={submit}>
      {/* バナー + アイコン（プレビュー付きアップロード） */}
      <div class="cform__media">
        <div class="cform__banner" style={banner ? `background-image:url(${banner})` : ""}>
          <button type="button" class="cform__bannerbtn" onClick={() => bannerRef.current?.click()} aria-label="背景画像を変更">
            {bannerUploading ? <Loader2 size={16} class="cform__spin" /> : <Camera size={16} />}
            <span>背景画像</span>
          </button>
          <input ref={bannerRef} type="file" accept="image/*" onChange={onBannerFile} hidden />
        </div>
        <div class="cform__avatar">
          <span class="avatar avatar--square" style="width:72px;height:72px;font-size:28px">
            {icon ? <img src={icon} alt="" /> : <span aria-hidden="true">{initial}</span>}
          </span>
          <button type="button" class="cform__avabtn" onClick={() => iconRef.current?.click()} aria-label="アイコンを変更">
            {iconUploading ? <Loader2 size={14} class="cform__spin" /> : <Camera size={14} />}
          </button>
          <input ref={iconRef} type="file" accept="image/*" onChange={onIconFile} hidden />
        </div>
      </div>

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

      <label>公開範囲</label>
      <div class="cform__vis">
        <button
          type="button"
          class={`cform__visopt${visibility === "public" ? " is-active" : ""}`}
          onClick={() => setVisibility("public")}
          aria-pressed={visibility === "public"}
        >
          <Globe size={15} /> 公開
        </button>
        <button
          type="button"
          class={`cform__visopt${visibility === "private" ? " is-active" : ""}`}
          onClick={() => setVisibility("private")}
          aria-pressed={visibility === "private"}
        >
          <Lock size={15} /> メンバー限定
        </button>
      </div>

      {error && <span class="error">{error}</span>}
      <div>
        <button class="btn btn--primary btn--sm" type="submit" disabled={busy || iconUploading || bannerUploading}>
          {busy ? "作成中..." : "グループを作成"}
        </button>
      </div>

      <style>{`
        .cform__media { margin-bottom: 4px; }
        .cform__banner {
          position: relative; height: 120px; border-radius: var(--r-md);
          background-color: var(--n-150); background-size: cover; background-position: center;
          background-image: linear-gradient(135deg, var(--n-300), var(--n-150));
          border: 1px solid var(--border);
        }
        .cform__bannerbtn, .cform__avabtn {
          position: absolute; display: inline-flex; align-items: center; gap: 6px;
          border: none; cursor: pointer; color: #fff; background: rgba(0,0,0,0.55);
          font-size: 0.78rem; font-weight: 600;
        }
        .cform__bannerbtn { right: 10px; bottom: 10px; padding: 6px 10px; border-radius: 999px; }
        .cform__bannerbtn:hover, .cform__avabtn:hover { background: rgba(0,0,0,0.72); }
        .cform__avatar { position: relative; width: 72px; margin: -36px 0 0 14px; }
        .cform__avatar .avatar { box-shadow: 0 0 0 4px var(--surface); }
        .cform__avabtn {
          right: -4px; bottom: -4px; width: 28px; height: 28px; padding: 0;
          border-radius: 999px; justify-content: center; box-shadow: 0 0 0 2px var(--surface);
        }
        .cform__spin { animation: cform-spin 0.8s linear infinite; }
        @keyframes cform-spin { to { transform: rotate(360deg); } }
        .cform__vis { display: flex; flex-direction: row; gap: 8px; }
        .cform__visopt {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 7px 12px; border: 1px solid var(--border); border-radius: var(--r-md);
          background: var(--surface); cursor: pointer; color: var(--text);
          font-size: 0.85rem; font-weight: 600;
        }
        .cform__visopt:hover { background: var(--hover); }
        .cform__visopt.is-active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
        .cform__visopt > svg { flex: none; color: var(--text-3); }
        .cform__visopt.is-active > svg { color: var(--accent); }
      `}</style>
    </form>
  );
}
