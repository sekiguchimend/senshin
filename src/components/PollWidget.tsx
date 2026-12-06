import { useEffect, useState } from "preact/hooks";
import { Check } from "lucide-preact";
import { api } from "../lib/client";

interface Option {
  id: string;
  text: string;
  voteCount: number;
}
interface Props {
  postId: string;
  options: Option[];
  votedOptionIds: string[];
  multiple: boolean;
  expiresAt: number | null; // epoch ms（null=無期限）
  loggedIn: boolean;
}

function remaining(ms: number): string {
  const d = Math.floor(ms / 86400000);
  if (d > 0) return `残り${d}日`;
  const h = Math.floor(ms / 3600000);
  if (h > 0) return `残り${h}時間`;
  const m = Math.floor(ms / 60000);
  if (m > 0) return `残り${m}分`;
  return "まもなく締切";
}

export default function PollWidget({ postId, options: initial, votedOptionIds, multiple, expiresAt, loggedIn }: Props) {
  const [options, setOptions] = useState<Option[]>(initial);
  const [voted, setVoted] = useState<Set<string>>(new Set(votedOptionIds));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());

  const expired = expiresAt != null && now >= expiresAt;
  const hasVoted = voted.size > 0;
  // 投票後は結果を表示しつつ、締切まで投票し直し可（単一=変更/取り消し、複数=トグル）。
  const showResults = hasVoted || !loggedIn || expired;
  const locked = expired;
  const total = options.reduce((n, o) => n + o.voteCount, 0);

  // 締切カウント更新（締切前のみ）
  useEffect(() => {
    if (expired) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [expired]);

  // 結果のライブ更新（締切前かつ結果表示中のみ）
  useEffect(() => {
    if (!showResults || expired) return;
    const id = setInterval(async () => {
      if (document.hidden) return; // 非表示タブでは更新しない
      const { ok, data } = await api<{ options: Option[]; votedOptionIds: string[] }>(`/api/posts/${postId}/poll`);
      if (ok && data) {
        setOptions(data.options);
        setVoted(new Set(data.votedOptionIds));
      }
    }, 8000);
    return () => clearInterval(id);
  }, [showResults, expired, postId]);

  async function vote(optionId: string) {
    if (busy || locked) return;
    if (!loggedIn) { window.location.href = "/login"; return; }
    setBusy(true);
    setErr("");
    const { ok, data } = await api<{ options: Option[]; votedOptionIds: string[] }>(`/api/posts/${postId}/pollvote`, {
      method: "POST",
      body: JSON.stringify({ optionId }),
    });
    setBusy(false);
    if (ok && data) {
      setOptions(data.options);
      setVoted(new Set(data.votedOptionIds));
    } else {
      setErr((data as any)?.error ?? "投票に失敗しました");
    }
  }

  return (
    <div class="poll">
      {options.map((o) => {
        const pct = total > 0 ? Math.round((o.voteCount / total) * 100) : 0;
        const isVoted = voted.has(o.id);
        return (
          <button
            type="button"
            key={o.id}
            class={`poll__opt ${isVoted ? "is-voted" : ""} ${showResults ? "is-result" : ""} ${multiple ? "is-multi" : ""}`}
            disabled={locked || busy}
            aria-pressed={isVoted}
            onClick={() => vote(o.id)}
          >
            {showResults && <span class="poll__bar" style={`width:${pct}%`} />}
            {multiple && !expired && (
              <span class={`poll__box ${isVoted ? "is-on" : ""}`} aria-hidden="true">{isVoted && <Check size={12} />}</span>
            )}
            <span class="poll__text">{o.text}</span>
            {showResults && <span class="poll__pct">{pct}%</span>}
          </button>
        );
      })}
      <div class="poll__meta">
        {total} 票
        {multiple && " · 複数選択可"}
        {hasVoted && " · 投票済み"}
        {!loggedIn && " · ログインで投票"}
        {expiresAt != null && (expired ? " · 締め切り" : ` · ${remaining(expiresAt - now)}`)}
      </div>
      {err && <p class="error">{err}</p>}
    </div>
  );
}
