import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  slug: string;
  initialJoined: boolean;
  loggedIn: boolean;
}

export default function JoinButton({ slug, initialJoined, loggedIn }: Props) {
  const [joined, setJoined] = useState(initialJoined);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    setBusy(true);
    const action = joined ? "leave" : "join";
    const { ok } = await api(`/api/communities/${slug}/${action}`, { method: "POST" });
    if (ok) setJoined(!joined);
    setBusy(false);
  }

  // 参加中は outline（二次アクション）、未参加は primary。状態を見た目で区別。
  return (
    <button
      class={`btn btn--sm ${joined ? "btn--outline" : "btn--primary"}`}
      onClick={toggle}
      disabled={busy}
      aria-pressed={joined}
    >
      {joined ? "参加中 ✓" : "参加する"}
    </button>
  );
}
