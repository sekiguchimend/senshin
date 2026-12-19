import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Community {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  iconImage: string | null;
  memberCount: number;
}

// サインアップ直後の興味グループ選択。複数選んで参加 or スキップ。
export default function OnboardingPicker({ communities }: { communities: Community[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function complete(ids: string[]) {
    setBusy(true);
    await api("/api/users/me/onboarding", {
      method: "POST",
      body: JSON.stringify({ communityIds: ids }),
    });
    window.location.href = "/";
  }

  const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);
  const count = selected.size;

  return (
    <div class="onb">
      <header class="onb__hero">
        <div class="onb__spark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
            <path d="M5 3v4" /><path d="M3 5h4" /><path d="M19 17v4" /><path d="M17 19h4" />
          </svg>
        </div>
        <h1 class="onb__title">どんなことに興味ある？</h1>
        <p class="onb__sub">グループに参加すると、ホームのフィードがあなた好みに整います。<br class="onb__brk" />あとでいつでも変更できます。</p>
      </header>

      {communities.length === 0 ? (
        <p class="onb__empty">表示できるグループがありません。</p>
      ) : (
        <div class="onb__grid">
          {communities.map((c) => {
            const on = selected.has(c.id);
            const letter = (c.title || c.slug).slice(0, 1).toUpperCase();
            return (
              <button
                type="button"
                key={c.id}
                class={`onb__card ${on ? "is-on" : ""}`}
                aria-pressed={on}
                onClick={() => toggle(c.id)}
              >
                {on && <span class="onb__badge" aria-hidden="true">✓</span>}
                <span class="onb__icon" aria-hidden="true">
                  {c.iconImage ? <img src={c.iconImage} alt="" /> : <span class="onb__iconph">{letter}</span>}
                </span>
                <span class="onb__name">{c.title}</span>
                <span class="onb__meta">g/{c.slug} · {fmt(c.memberCount)}人</span>
              </button>
            );
          })}
        </div>
      )}

      <div class="onb__bar">
        <button type="button" class="onb__skip" disabled={busy} onClick={() => complete([])}>
          スキップ
        </button>
        <button type="button" class="onb__go" disabled={busy} onClick={() => complete([...selected])}>
          {busy ? "処理中…" : count ? `${count}件のグループで始める` : "始める"}
        </button>
      </div>
    </div>
  );
}
