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
    // 完了したらホームへ（フィードが参加グループで個人化される）
    window.location.href = "/";
  }

  const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);

  return (
    <div class="onb">
      <div class="onb__head">
        <h1 class="onb__title">興味のあるグループを選ぼう</h1>
        <p class="onb__sub">参加すると、ホームのフィードがあなた好みに最適化されます。あとからいつでも変更できます。</p>
      </div>

      {communities.length === 0 ? (
        <p class="muted" style="text-align:center">表示できるグループがありません。</p>
      ) : (
        <div class="onb__grid">
          {communities.map((c) => {
            const on = selected.has(c.id);
            return (
              <button
                type="button"
                key={c.id}
                class={`onb__card ${on ? "is-on" : ""}`}
                aria-pressed={on}
                onClick={() => toggle(c.id)}
              >
                <span class="onb__icon" aria-hidden="true">
                  {c.iconImage ? (
                    <img src={c.iconImage} alt="" />
                  ) : (
                    <span class="onb__iconph">{(c.title || c.slug).slice(0, 1).toUpperCase()}</span>
                  )}
                </span>
                <span class="onb__info">
                  <span class="onb__name">{c.title}</span>
                  <span class="onb__meta">g/{c.slug} · {fmt(c.memberCount)}人</span>
                </span>
                <span class="onb__check" aria-hidden="true">{on ? "✓" : "+"}</span>
              </button>
            );
          })}
        </div>
      )}

      <div class="onb__actions">
        <button type="button" class="btn btn--ghost" disabled={busy} onClick={() => complete([])}>
          スキップ
        </button>
        <button
          type="button"
          class="btn btn--primary"
          disabled={busy}
          onClick={() => complete([...selected])}
        >
          {busy ? "処理中…" : selected.size ? `${selected.size}件のグループに参加して始める` : "参加せずに始める"}
        </button>
      </div>
    </div>
  );
}
