import { useEffect, useState } from "preact/hooks";
import { api } from "../lib/client";
import {
  pushSupported,
  isSubscribed,
  subscribePush,
  unsubscribePush,
  permission,
} from "../lib/push-client";

type Theme = "light" | "dark" | "system";
interface Settings {
  theme: Theme;
  showNsfw: boolean;
  notifyReplies: boolean;
  notifyFollows: boolean;
  notifyMentions: boolean;
  notifyMessages: boolean;
}

function applyTheme(mode: Theme) {
  const el = document.documentElement;
  el.setAttribute("data-theme-mode", mode);
  const dark =
    mode === "dark" ||
    (mode === "system" &&
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  el.setAttribute("data-theme", dark ? "dark" : "light");
}

function Toggle({
  checked,
  onChange,
  label,
  desc,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  desc?: string;
  disabled?: boolean;
}) {
  return (
    <label class={`set-row ${disabled ? "is-disabled" : ""}`}>
      <span class="set-row__text">
        <span class="set-row__label">{label}</span>
        {desc && <span class="set-row__desc">{desc}</span>}
      </span>
      <span class={`switch ${checked ? "is-on" : ""}`}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange((e.target as HTMLInputElement).checked)}
        />
        <span class="switch__dot" />
      </span>
    </label>
  );
}

export default function SettingsForm({ initial }: { initial: Settings }) {
  const [s, setS] = useState<Settings>(initial);
  const [saved, setSaved] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const [delConfirm, setDelConfirm] = useState(false);
  const [delBusy, setDelBusy] = useState(false);

  // Push 購読状態
  const [supported] = useState(() => pushSupported());
  const [subscribed, setSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");

  useEffect(() => {
    if (supported) isSubscribed().then(setSubscribed);
  }, [supported]);

  async function patch(partial: Partial<Settings>) {
    const prev = s;
    setS((cur) => ({ ...cur, ...partial }));
    setSaveErr("");
    const { ok } = await api("/api/users/me/settings", {
      method: "PATCH",
      body: JSON.stringify(partial),
    });
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } else {
      // 失敗したら元に戻す
      setS(prev);
      if (partial.theme) applyTheme(prev.theme);
      setSaveErr("保存に失敗しました。通信環境を確認してください");
    }
  }

  function setTheme(mode: Theme) {
    applyTheme(mode);
    patch({ theme: mode });
  }

  async function togglePush() {
    setPushBusy(true);
    setPushMsg("");
    try {
      if (subscribed) {
        await unsubscribePush();
        setSubscribed(false);
      } else {
        const key =
          document.querySelector('meta[name="vapid-key"]')?.getAttribute("content") ?? "";
        const res = await subscribePush(key);
        if (res.ok) setSubscribed(true);
        else setPushMsg(res.error ?? "登録に失敗しました");
      }
    } finally {
      setPushBusy(false);
    }
  }

  const themes: Array<[Theme, string]> = [
    ["light", "ライト"],
    ["dark", "ダーク"],
    ["system", "端末に合わせる"],
  ];

  return (
    <div class="settings">
      <section class="settings__sec">
        <h2 class="settings__h">表示</h2>
        <div class="set-row set-row--stack">
          <span class="set-row__text">
            <span class="set-row__label">テーマ</span>
            <span class="set-row__desc">サイト全体の配色</span>
          </span>
          <div class="seg">
            {themes.map(([val, label]) => (
              <button
                type="button"
                key={val}
                class={`seg__btn ${s.theme === val ? "is-on" : ""}`}
                onClick={() => setTheme(val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Toggle
          label="NSFW コンテンツを表示"
          desc="センシティブな投稿を表示します"
          checked={s.showNsfw}
          onChange={(v) => patch({ showNsfw: v })}
        />
      </section>

      <section class="settings__sec">
        <h2 class="settings__h">プッシュ通知</h2>
        <div class="set-row">
          <span class="set-row__text">
            <span class="set-row__label">この端末で通知を受け取る</span>
            <span class="set-row__desc">
              {supported
                ? subscribed
                  ? "この端末は通知を受け取ります"
                  : permission() === "denied"
                    ? "ブラウザで通知がブロックされています。設定から許可してください"
                    : "オンにするとブラウザ/OSの通知が届きます"
                : "この端末は Web Push に対応していません"}
            </span>
          </span>
          <button
            type="button"
            class={`btn btn--sm ${subscribed ? "btn--outline" : ""}`}
            disabled={!supported || pushBusy || permission() === "denied"}
            onClick={togglePush}
          >
            {pushBusy ? "処理中…" : subscribed ? "オフにする" : "オンにする"}
          </button>
        </div>
        {pushMsg && <p class="settings__err">{pushMsg}</p>}

        <Toggle
          label="返信・コメント"
          desc="自分の投稿やコメントへの反応"
          checked={s.notifyReplies}
          onChange={(v) => patch({ notifyReplies: v })}
        />
        <Toggle
          label="フォロー"
          desc="フォローされたとき"
          checked={s.notifyFollows}
          onChange={(v) => patch({ notifyFollows: v })}
        />
        <Toggle
          label="メンション"
          desc="@ユーザー名 で呼ばれたとき"
          checked={s.notifyMentions}
          onChange={(v) => patch({ notifyMentions: v })}
        />
        <Toggle
          label="メッセージ"
          desc="ダイレクトメッセージを受け取ったとき"
          checked={s.notifyMessages}
          onChange={(v) => patch({ notifyMessages: v })}
        />
      </section>

      <section class="settings__sec">
        <h2 class="settings__h">アカウント</h2>
        <div class="set-row">
          <span class="set-row__text">
            <span class="set-row__label">アカウントを削除</span>
            <span class="set-row__desc">投稿・コメント・メッセージなどがすべて削除されます。元に戻せません。</span>
          </span>
          {!delConfirm ? (
            <button type="button" class="btn btn--sm btn--danger" onClick={() => setDelConfirm(true)}>削除</button>
          ) : (
            <span class="set-row__confirm">
              <button
                type="button"
                class="btn btn--sm btn--danger"
                disabled={delBusy}
                onClick={async () => {
                  setDelBusy(true);
                  const { ok } = await api("/api/users/me", { method: "DELETE" });
                  if (ok) {
                    await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", credentials: "same-origin" }).catch(() => {});
                    window.location.href = "/";
                  } else {
                    setDelBusy(false);
                    setSaveErr("削除に失敗しました");
                  }
                }}
              >
                {delBusy ? "削除中…" : "本当に削除する"}
              </button>
              <button type="button" class="btn btn--ghost btn--sm" onClick={() => setDelConfirm(false)}>やめる</button>
            </span>
          )}
        </div>
      </section>

      {saveErr && <p class="settings__err">{saveErr}</p>}
      <div class={`settings__saved ${saved ? "is-show" : ""}`}>保存しました</div>
    </div>
  );
}
