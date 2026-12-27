import { useState, useRef } from "preact/hooks";
import { Pencil, X, Camera, Loader2 } from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

interface Props {
  username: string;
  name: string;
  bio?: string | null;
  image?: string | null;
  banner?: string | null;
  email?: string | null;
}

export default function ProfileEdit({ username, name, bio = null, image = null, banner = null, email = null }: Props) {
  const [open, setOpen] = useState(false);
  const [nm, setNm] = useState(name);
  const [un, setUn] = useState(username);
  const [bioV, setBioV] = useState(bio ?? "");
  const [img, setImg] = useState<string | null>(image);
  const [cover, setCover] = useState<string | null>(banner);
  const [uploading, setUploading] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  // ログイン情報
  const [newEmail, setNewEmail] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [acctMsg, setAcctMsg] = useState("");
  const [acctErr, setAcctErr] = useState("");
  const [acctBusy, setAcctBusy] = useState(false);

  const initial = (nm || un || "?").trim().charAt(0) || "?";

  function openModal() {
    setNm(name); setUn(username); setBioV(bio ?? ""); setImg(image); setCover(banner); setError("");
    setNewEmail(""); setCurPw(""); setNewPw(""); setAcctMsg(""); setAcctErr("");
    setOpen(true);
  }

  async function onCoverFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const bad = checkImageFile(file);
    if (bad) { setError(bad); return; }
    setError("");
    setCoverUploading(true);
    const form = new FormData();
    form.append("file", file);
    const { ok, data } = await api<{ url: string; error?: string }>("/api/upload", { method: "POST", body: form });
    setCoverUploading(false);
    if (ok && data?.url) setCover(data.url);
    else setError(data?.error ?? "画像のアップロードに失敗しました");
  }

  async function changeEmail() {
    if (acctBusy) return;
    if (!/.+@.+\..+/.test(newEmail.trim())) { setAcctErr("正しいメールアドレスを入力してください"); return; }
    setAcctBusy(true); setAcctErr(""); setAcctMsg("");
    const { ok, data } = await api("/api/auth/change-email", {
      method: "POST",
      body: JSON.stringify({ newEmail: newEmail.trim(), callbackURL: "/" }),
    });
    setAcctBusy(false);
    if (ok) { setAcctMsg("確認メールを送信しました。現在のメールのリンクで承認してください。"); setNewEmail(""); }
    else setAcctErr((data as any)?.message ?? "メールアドレスの変更に失敗しました");
  }

  async function changePassword() {
    if (acctBusy) return;
    if (curPw.length < 1) { setAcctErr("現在のパスワードを入力してください"); return; }
    if (newPw.length < 8) { setAcctErr("新しいパスワードは8文字以上です"); return; }
    setAcctBusy(true); setAcctErr(""); setAcctMsg("");
    const { ok, data } = await api("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword: curPw, newPassword: newPw, revokeOtherSessions: true }),
    });
    setAcctBusy(false);
    if (ok) { setAcctMsg("パスワードを変更しました。"); setCurPw(""); setNewPw(""); }
    else setAcctErr((data as any)?.message ?? "パスワードの変更に失敗しました（現在のパスワードを確認してください）");
  }

  async function onFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const bad = checkImageFile(file);
    if (bad) { setError(bad); return; }
    setError("");
    setUploading(true);
    const form = new FormData();
    form.append("file", file);
    const { ok, data } = await api<{ url: string; error?: string }>("/api/upload", { method: "POST", body: form });
    setUploading(false);
    if (ok && data?.url) setImg(data.url);
    else setError(data?.error ?? "画像のアップロードに失敗しました");
  }

  async function save() {
    if (saving) return;
    const name2 = nm.trim(), user2 = un.trim();
    if (!name2) { setError("表示名を入力してください"); return; }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(user2)) { setError("ユーザー名は英数字と_で3〜20文字です"); return; }
    setSaving(true); setError("");
    const { ok, data } = await api<{ ok: boolean; error?: string }>("/api/users/me", {
      method: "PATCH",
      body: JSON.stringify({ name: name2, username: user2, bio: bioV.trim() || null, image: img, banner: cover }),
    });
    setSaving(false);
    if (ok) {
      if (user2 !== username) window.location.href = `/u/${user2}`;
      else window.location.reload();
    } else {
      setError(data?.error ?? "保存に失敗しました");
    }
  }

  return (
    <>
      <button type="button" class="btn btn--outline btn--sm" onClick={openModal}>
        <Pencil size={15} /> プロフィールを編集
      </button>

      {open && (
        <div class="pedit" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div class="pedit__box" role="dialog" aria-label="プロフィールを編集">
            <header class="pedit__head">
              <span class="pedit__title">プロフィールを編集</span>
              <button type="button" class="pedit__x" onClick={() => setOpen(false)} aria-label="閉じる"><X size={20} /></button>
            </header>

            <div class="pedit__body">
              {/* カバー画像 */}
              <div class="pedit__cover" style={cover ? `background-image:url(${cover})` : ""}>
                <button type="button" class="pedit__coverbtn" onClick={() => coverRef.current?.click()} aria-label="カバー画像を変更">
                  {coverUploading ? <Loader2 size={16} class="pedit__spin" /> : <Camera size={16} />}
                  <span>カバー画像</span>
                </button>
                <input ref={coverRef} type="file" accept="image/*" onChange={onCoverFile} hidden />
              </div>

              <div class="pedit__avatar pedit__avatar--oncover">
                <span class="avatar" style="width:84px;height:84px;font-size:32px">
                  {img ? <img src={img} alt="" /> : <span aria-hidden="true">{initial}</span>}
                </span>
                <button type="button" class="pedit__avabtn" onClick={() => fileRef.current?.click()} aria-label="アイコンを変更">
                  {uploading ? <Loader2 size={16} class="pedit__spin" /> : <Camera size={16} />}
                </button>
                <input ref={fileRef} type="file" accept="image/*" onChange={onFile} hidden />
              </div>

              <label class="pedit__field">
                <span>表示名</span>
                <input class="pedit__input" value={nm} maxLength={50} onInput={(e) => setNm((e.target as HTMLInputElement).value)} />
              </label>
              <label class="pedit__field">
                <span>ユーザー名</span>
                <div class="pedit__at">
                  <span>@</span>
                  <input class="pedit__input" value={un} maxLength={20} onInput={(e) => setUn((e.target as HTMLInputElement).value)} />
                </div>
              </label>
              <label class="pedit__field">
                <span>自己紹介</span>
                <textarea class="pedit__input pedit__textarea" value={bioV} maxLength={300}
                          onInput={(e) => setBioV((e.target as HTMLTextAreaElement).value)} placeholder="自己紹介（任意）" />
              </label>

              {error && <p class="error pedit__error">{error}</p>}

              {/* ログイン情報 */}
              <div class="pedit__section">
                <div class="pedit__sectitle">ログイン情報</div>
                <label class="pedit__field">
                  <span>メールアドレス{email ? `（現在: ${email}）` : ""}</span>
                  <div class="pedit__inline">
                    <input class="pedit__input" type="email" value={newEmail} placeholder="新しいメールアドレス"
                           onInput={(e) => setNewEmail((e.target as HTMLInputElement).value)} />
                    <button type="button" class="btn btn--outline btn--sm" onClick={changeEmail} disabled={acctBusy || !newEmail.trim()}>変更</button>
                  </div>
                </label>
                <label class="pedit__field">
                  <span>パスワードの変更</span>
                  <input class="pedit__input" type="password" value={curPw} placeholder="現在のパスワード" autocomplete="current-password"
                         onInput={(e) => setCurPw((e.target as HTMLInputElement).value)} />
                  <div class="pedit__inline">
                    <input class="pedit__input" type="password" value={newPw} placeholder="新しいパスワード（8文字以上）" autocomplete="new-password"
                           onInput={(e) => setNewPw((e.target as HTMLInputElement).value)} />
                    <button type="button" class="btn btn--outline btn--sm" onClick={changePassword} disabled={acctBusy || !curPw || !newPw}>変更</button>
                  </div>
                </label>
                {acctMsg && <p class="auth-notice pedit__error">{acctMsg}</p>}
                {acctErr && <p class="error pedit__error">{acctErr}</p>}
              </div>
            </div>

            <footer class="pedit__foot">
              <button type="button" class="btn btn--ghost" onClick={() => setOpen(false)}>キャンセル</button>
              <button type="button" class="btn btn--primary" onClick={save} disabled={saving || uploading}>
                {saving ? "保存中…" : "保存"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
