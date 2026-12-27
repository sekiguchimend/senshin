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
// デザインは雑誌的ミニマル: 上部セグメントプログレス / 明朝見出し / 黒ピルボタン。
export default function OnboardingPicker({ communities, people }: { communities: Community[]; people: Person[] }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [groups, setGroups] = useState<Set<string>>(new Set());
  const [follows, setFollows] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const hasStep2 = people.length > 0;
  const total = hasStep2 ? 2 : 1;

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

  const primaryLabel =
    step === 1
      ? hasStep2
        ? groups.size
          ? `次へ（${groups.size}）`
          : "次へ"
        : busy
          ? "処理中…"
          : groups.size
            ? `${groups.size}件で始める`
            : "始める"
      : busy
        ? "処理中…"
        : follows.size
          ? `${follows.size}人をフォローして始める`
          : "始める";

  return (
    <div class="onb">
      {/* 上部セグメント型プログレス */}
      <div class="onb__progress" aria-hidden="true">
        {Array.from({ length: total }).map((_, i) => (
          <span class={`onb__seg ${i < step ? "is-done" : ""}`}></span>
        ))}
      </div>

      <div class="onb__head">
        <div class="onb__art" aria-hidden="true">
          <img
            src={step === 1 ? "/illustrations/group.svg" : "/illustrations/search-g2.svg"}
            alt=""
            class="onb__artimg"
            loading="eager"
          />
        </div>
        <p class="onb__count">{step} / {total}</p>
        {step === 1 ? (
          <>
            <h1 class="onb__title">どんなことに興味ある？</h1>
            <p class="onb__sub">興味のあるグループを選ぶと、フィードがあなた好みに整います。</p>
          </>
        ) : (
          <>
            <h1 class="onb__title">気になる人をフォロー</h1>
            <p class="onb__sub">フォローすると、その人の投稿が届きやすくなります。</p>
          </>
        )}
      </div>

      <div class={`onb__list ${step === 2 ? "onb__list--scroll" : ""}`}>
        {step === 1 ? (
          communities.length === 0 ? (
            <p class="onb__empty">表示できるグループがありません。</p>
          ) : (
            <div class="onb__pills">
              {communities.map((c) => {
                const on = groups.has(c.id);
                return (
                  <button type="button" key={c.id} class={`onb__pill ${on ? "is-on" : ""}`} aria-pressed={on} onClick={() => toggle(groups, setGroups, c.id)}>
                    <span class="onb__pillcheck" aria-hidden="true">{on ? "✓" : "+"}</span>
                    <span class="onb__pilltext">{c.title}</span>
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
                    {p.image ? <img src={p.image} alt="" /> : <span class="onb__chipph">{letter}</span>}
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
      </div>

      <div class="onb__foot">
        <button
          type="button"
          class="onb__go"
          disabled={busy}
          onClick={() => (step === 1 && hasStep2 ? setStep(2) : complete())}
        >
          {primaryLabel}
        </button>
        {step === 1 ? (
          <button type="button" class="onb__skip" disabled={busy} onClick={complete}>スキップ</button>
        ) : (
          <button type="button" class="onb__skip" disabled={busy} onClick={() => setStep(1)}>戻る</button>
        )}
      </div>
    </div>
  );
}
