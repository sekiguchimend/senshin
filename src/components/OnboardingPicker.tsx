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
interface Person {
  username: string;
  name: string;
  image: string | null;
}

// サインアップ直後の2ステップ・オンボーディング。
// アルゴリズムの2つの個人化信号を初期化する: ①興味グループ参加(親和性) ②フォロー。
export default function OnboardingPicker({ communities, people }: { communities: Community[]; people: Person[] }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [groups, setGroups] = useState<Set<string>>(new Set());
  const [follows, setFollows] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const hasStep2 = people.length > 0;

  function toggle(set: Set<string>, setter: (s: Set<string>) => void, key: string) {
    const next = new Set(set);
    next.has(key) ? next.delete(key) : next.add(key);
    setter(next);
  }

  async function complete() {
    setBusy(true);
    await api("/api/users/me/onboarding", {
      method: "POST",
      body: JSON.stringify({ communityIds: [...groups], followUsernames: [...follows] }),
    });
    window.location.href = "/";
  }

  const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);

  return (
    <div class="onb">
      <header class="onb__hero">
        <div class="onb__spark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
            <path d="M5 3v4" /><path d="M3 5h4" /><path d="M19 17v4" /><path d="M17 19h4" />
          </svg>
        </div>
        {hasStep2 && (
          <div class="onb__steps" aria-hidden="true">
            <span class={`onb__dot ${step === 1 ? "is-on" : ""}`}></span>
            <span class={`onb__dot ${step === 2 ? "is-on" : ""}`}></span>
          </div>
        )}
        {step === 1 ? (
          <>
            <h1 class="onb__title">どんなことに興味ある？</h1>
            <p class="onb__sub">グループに参加すると、ホームのフィードがあなた好みに整います。あとで変更できます。</p>
          </>
        ) : (
          <>
            <h1 class="onb__title">気になる人をフォロー</h1>
            <p class="onb__sub">フォローすると、その人の投稿がフィードに届きやすくなります。</p>
          </>
        )}
      </header>

      {step === 1 ? (
        communities.length === 0 ? (
          <p class="onb__empty">表示できるグループがありません。</p>
        ) : (
          <div class="onb__grid">
            {communities.map((c) => {
              const on = groups.has(c.id);
              const letter = (c.title || c.slug).slice(0, 1).toUpperCase();
              return (
                <button type="button" key={c.id} class={`onb__card ${on ? "is-on" : ""}`} aria-pressed={on} onClick={() => toggle(groups, setGroups, c.id)}>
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
        )
      ) : (
        <div class="onb__people">
          {people.map((p) => {
            const on = follows.has(p.username);
            const letter = (p.name || p.username).slice(0, 1).toUpperCase();
            return (
              <button type="button" key={p.username} class={`onb__prow ${on ? "is-on" : ""}`} aria-pressed={on} onClick={() => toggle(follows, setFollows, p.username)}>
                <span class="onb__pav" aria-hidden="true">
                  {p.image ? <img src={p.image} alt="" /> : <span class="onb__iconph">{letter}</span>}
                </span>
                <span class="onb__pinfo">
                  <span class="onb__pname">{p.name}</span>
                  <span class="onb__phandle">@{p.username}</span>
                </span>
                <span class={`onb__follow ${on ? "is-on" : ""}`}>{on ? "フォロー中" : "フォロー"}</span>
              </button>
            );
          })}
        </div>
      )}

      <div class="onb__bar">
        {step === 1 ? (
          <>
            <button type="button" class="onb__skip" disabled={busy} onClick={complete}>スキップ</button>
            <button
              type="button"
              class="onb__go"
              disabled={busy}
              onClick={() => (hasStep2 ? setStep(2) : complete())}
            >
              {hasStep2 ? (groups.size ? `${groups.size}件選択 · 次へ` : "次へ") : busy ? "処理中…" : groups.size ? `${groups.size}件のグループで始める` : "始める"}
            </button>
          </>
        ) : (
          <>
            <button type="button" class="onb__skip" disabled={busy} onClick={() => setStep(1)}>戻る</button>
            <button type="button" class="onb__go" disabled={busy} onClick={complete}>
              {busy ? "処理中…" : follows.size ? `${follows.size}人をフォローして始める` : "始める"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
