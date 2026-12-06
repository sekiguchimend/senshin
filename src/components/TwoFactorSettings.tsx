import { useState } from "preact/hooks";
import { api } from "../lib/client";

// 2要素認証(TOTP)の有効化/無効化。better-auth の twoFactor プラグインを使用。
// シークレットを外部に送らないため QR ではなく手動キー入力方式。
export default function TwoFactorSettings({ enabled: initialEnabled }: { enabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [stage, setStage] = useState<"idle" | "password" | "verify">("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [uri, setUri] = useState("");
  const [backup, setBackup] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  function reset() {
    setStage("idle"); setPassword(""); setCode(""); setSecret(""); setUri(""); setBackup([]); setErr(""); setBusy(false);
  }

  async function startEnable() {
    setErr(""); setBusy(true);
    const { ok, data } = await api<{ totpURI?: string; backupCodes?: string[]; error?: string }>(
      "/api/auth/two-factor/enable",
      { method: "POST", body: JSON.stringify({ password }) },
    );
    setBusy(false);
    if (ok && data?.totpURI) {
      setUri(data.totpURI);
      try { setSecret(new URL(data.totpURI).searchParams.get("secret") ?? ""); } catch {}
      setBackup(data.backupCodes ?? []);
      setStage("verify");
    } else {
      setErr((data as any)?.message ?? "パスワードが正しくありません");
    }
  }

  async function confirm() {
    setErr(""); setBusy(true);
    const { ok, data } = await api("/api/auth/two-factor/verify-totp", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    setBusy(false);
    if (ok) { setEnabled(true); reset(); }
    else setErr((data as any)?.message ?? "コードが正しくありません");
  }

  async function disable() {
    setErr(""); setBusy(true);
    const { ok, data } = await api("/api/auth/two-factor/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    setBusy(false);
    if (ok) { setEnabled(false); reset(); }
    else setErr((data as any)?.message ?? "パスワードが正しくありません");
  }

  return (
    <div class="twofa">
      <div class="set-row">
        <span class="set-row__text">
          <span class="set-row__label">二要素認証（2FA）</span>
          <span class="set-row__desc">{enabled ? "有効です。ログイン時に認証アプリのコードが必要です。" : "認証アプリ(TOTP)で保護します。"}</span>
        </span>
        {enabled ? (
          stage === "idle" ? (
            <button type="button" class="btn btn--sm btn--outline" onClick={() => setStage("password")}>無効化</button>
          ) : null
        ) : (
          stage === "idle" ? (
            <button type="button" class="btn btn--sm btn--primary" onClick={() => setStage("password")}>有効化</button>
          ) : null
        )}
      </div>

      {stage === "password" && (
        <div class="twofa__panel">
          <label class="set-row__label">パスワードを確認</label>
          <input class="pedit__input" type="password" value={password} autocomplete="current-password"
                 onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
          <div class="twofa__actions">
            <button type="button" class="btn btn--sm btn--ghost" onClick={reset}>キャンセル</button>
            <button type="button" class="btn btn--sm btn--primary" disabled={busy || !password}
                    onClick={enabled ? disable : startEnable}>
              {busy ? "処理中…" : enabled ? "無効化する" : "次へ"}
            </button>
          </div>
        </div>
      )}

      {stage === "verify" && (
        <div class="twofa__panel">
          <p class="set-row__desc">認証アプリ（Google Authenticator / 1Password 等）に次のキーを手動で登録してください。</p>
          <div class="twofa__secret">{secret}</div>
          <p class="set-row__desc" style="word-break:break-all">URI: {uri}</p>
          {backup.length > 0 && (
            <>
              <p class="set-row__label">バックアップコード（安全な場所に保管）</p>
              <div class="twofa__backup">{backup.map((b) => <code key={b}>{b}</code>)}</div>
            </>
          )}
          <label class="set-row__label">アプリに表示された6桁コード</label>
          <input class="pedit__input" inputMode="numeric" maxLength={6} value={code}
                 onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
          <div class="twofa__actions">
            <button type="button" class="btn btn--sm btn--ghost" onClick={reset}>キャンセル</button>
            <button type="button" class="btn btn--sm btn--primary" disabled={busy || code.length < 6} onClick={confirm}>
              {busy ? "確認中…" : "有効化する"}
            </button>
          </div>
        </div>
      )}

      {err && <p class="settings__err">{err}</p>}
    </div>
  );
}
