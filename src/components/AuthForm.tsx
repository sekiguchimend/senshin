import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  mode: "login" | "register";
}

export default function AuthForm({ mode }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");

    if (mode === "register") {
      const { ok, data } = await api("/api/auth/sign-up/email", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          username,
          name: username,
        }),
      });
      if (ok) {
        window.location.href = "/";
      } else {
        setError(data?.message ?? data?.error ?? "登録に失敗しました");
        setBusy(false);
      }
    } else {
      const { ok, data } = await api("/api/auth/sign-in/email", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (ok) {
        window.location.href = "/";
      } else {
        setError(data?.message ?? data?.error ?? "ログインに失敗しました");
        setBusy(false);
      }
    }
  }

  return (
    <form class="stack" onSubmit={submit}>
      {mode === "register" && (
        <>
          <label>ユーザー名</label>
          <input
            value={username}
            onInput={(e) => setUsername((e.target as HTMLInputElement).value)}
            required
            minLength={3}
            maxLength={20}
            placeholder="英数字とアンダースコア"
          />
        </>
      )}
      <label>メールアドレス</label>
      <input
        type="email"
        value={email}
        onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
        required
      />
      <label>パスワード</label>
      <input
        type="password"
        value={password}
        onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
        required
        minLength={8}
      />
      {error && <span class="error">{error}</span>}
      <div>
        <button class="btn" type="submit" disabled={busy}>
          {busy ? "処理中..." : mode === "register" ? "登録" : "ログイン"}
        </button>
      </div>
    </form>
  );
}
