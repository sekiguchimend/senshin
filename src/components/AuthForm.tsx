import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  mode: "login" | "register";
}

// 入力欄の左に置く小さなアイコン（Lucide 風のライン）。
function FieldIcon({ kind }: { kind: "user" | "mail" | "lock" }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round" as const,
    "stroke-linejoin": "round" as const,
  };
  if (kind === "mail")
    return (
      <svg {...common}>
        <rect width="20" height="16" x="2" y="4" rx="2" />
        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
      </svg>
    );
  if (kind === "lock")
    return (
      <svg {...common}>
        <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

export default function AuthForm({ mode }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needVerify, setNeedVerify] = useState(false);
  const [busy, setBusy] = useState(false);

  function looksUnverified(data: any): boolean {
    const code = (data?.code ?? "").toString().toUpperCase();
    const msg = (data?.message ?? data?.error ?? "").toString();
    return code.includes("EMAIL_NOT_VERIFIED") || code.includes("VERIFI") || /verif|確認|認証/i.test(msg);
  }

  async function resend() {
    if (!email) { setError("メールアドレスを入力してください"); return; }
    await api("/api/auth/send-verification-email", {
      method: "POST",
      body: JSON.stringify({ email, callbackURL: "/" }),
    });
    setNotice("確認メールを再送しました。メール内のリンクから認証してください。");
  }

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setNeedVerify(false);

    if (mode === "register") {
      const { ok, data } = await api("/api/auth/sign-up/email", {
        method: "POST",
        body: JSON.stringify({ email, password, username, name: username }),
      });
      if (ok) {
        setNotice("確認メールを送信しました。メール内のリンクからメールアドレスを認証してください。");
        setNeedVerify(true);
      } else {
        setError(data?.message ?? data?.error ?? "登録に失敗しました");
      }
      setBusy(false);
    } else {
      const { ok, data } = await api("/api/auth/sign-in/email", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (ok) {
        window.location.href = "/";
      } else if (looksUnverified(data)) {
        setNeedVerify(true);
        setError("メールアドレスが未確認です。メール内のリンクから認証してください。");
        setBusy(false);
      } else {
        setError(data?.message ?? data?.error ?? "ログインに失敗しました");
        setBusy(false);
      }
    }
  }

  return (
    <form class="authform" onSubmit={submit}>
      {mode === "register" && (
        <div class="auth-field">
          <span class="auth-field__icon"><FieldIcon kind="user" /></span>
          <input
            value={username}
            onInput={(e) => setUsername((e.target as HTMLInputElement).value)}
            required
            minLength={3}
            maxLength={20}
            placeholder="ユーザー名（英数字と _ ）"
          />
        </div>
      )}

      <div class="auth-field">
        <span class="auth-field__icon"><FieldIcon kind="mail" /></span>
        <input
          type="email"
          value={email}
          onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
          required
          placeholder="メールアドレス"
        />
      </div>

      <div class="auth-field">
        <span class="auth-field__icon"><FieldIcon kind="lock" /></span>
        <input
          type={show ? "text" : "password"}
          value={password}
          onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
          required
          minLength={8}
          placeholder="パスワード"
        />
        <button
          type="button"
          class="auth-field__toggle"
          aria-label={show ? "パスワードを隠す" : "パスワードを表示"}
          onClick={() => setShow((s) => !s)}
        >
          {show ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
              <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
              <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
              <line x1="2" x2="22" y1="2" y2="22" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>

      {notice && <span class="auth-notice">{notice}</span>}
      {error && <span class="error">{error}</span>}
      {needVerify && (
        <button type="button" class="auth-resend" onClick={resend}>確認メールを再送する</button>
      )}

      <button class="btn btn--primary btn--block auth-submit" type="submit" disabled={busy}>
        {busy ? "..." : mode === "register" ? "Sign up" : "Login"}
      </button>
    </form>
  );
}
