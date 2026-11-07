import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  username: string;
  initialFollowing: boolean;
  initialBlocking: boolean;
  canMessage: boolean; // 被ブロック含め送信可能か（初期値）
}

export default function ProfileActions({
  username,
  initialFollowing,
  initialBlocking,
  canMessage,
}: Props) {
  const [following, setFollowing] = useState(initialFollowing);
  const [blocking, setBlocking] = useState(initialBlocking);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const messageable = canMessage && !blocking;

  async function toggleFollow() {
    if (busy || blocking) return;
    setBusy(true);
    const { ok, data } = await api(`/api/users/${username}/follow`, { method: "POST" });
    if (ok) setFollowing(data.following);
    setBusy(false);
  }

  async function toggleBlock() {
    if (busy) return;
    setBusy(true);
    const { ok, data } = await api(`/api/users/${username}/block`, { method: "POST" });
    if (ok) {
      setBlocking(data.blocked);
      if (data.blocked) setFollowing(false); // ブロックでフォロー解除
    }
    setBusy(false);
    setMenuOpen(false);
  }

  return (
    <div class="profile-actions">
      {!blocking && (
        <button
          class={`btn btn--sm ${following ? "btn--outline" : "btn--primary"}`}
          onClick={toggleFollow}
          disabled={busy}
        >
          {following ? "フォロー中" : "フォロー"}
        </button>
      )}

      {messageable ? (
        <a class="btn btn--outline btn--sm" href={`/messages/${username}`}>
          メッセージ
        </a>
      ) : (
        <button class="btn btn--outline btn--sm" disabled>
          メッセージ
        </button>
      )}

      <div class="profile-actions__more">
        <button
          class="btn btn--ghost btn--sm profile-actions__morebtn"
          aria-label="その他"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
        {menuOpen && (
          <div class="profile-actions__menu" role="menu">
            <button class="profile-actions__item" onClick={toggleBlock} disabled={busy}>
              {blocking ? "ブロックを解除" : "ブロックする"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
