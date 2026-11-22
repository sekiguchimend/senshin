import { useState } from "preact/hooks";
import { ArrowBigUp, ArrowBigDown, MessageSquare, Share2, Bookmark } from "lucide-preact";
import { api } from "../../lib/client";

interface Props {
  postId: string;
  permalink: string;
  initialScore: number;
  initialVote: number; // -1 | 0 | 1
  commentCount: number;
  loggedIn: boolean;
  initialSaved?: boolean;
}

// 掲示板の投稿アクションバー。板の投票モデル(上下票)に合わせた投票ピル +
// コメント(遷移) + 共有 / 保存(アクション)。Reddit 等の標準アナトミーに準拠。
export default function PostActionBar({
  postId,
  permalink,
  initialScore,
  initialVote,
  commentCount,
  loggedIn,
  initialSaved = false,
}: Props) {
  const [score, setScore] = useState(initialScore);
  const [vote, setVote] = useState(initialVote);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(initialSaved);
  const [savingBm, setSavingBm] = useState(false);
  const [shareLabel, setShareLabel] = useState("共有");

  async function cast(value: 1 | -1) {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    if (busy) return;
    setBusy(true);
    const prevVote = vote;
    const prevScore = score;
    const next = prevVote === value ? 0 : value;
    setVote(next);
    setScore(prevScore + (next - prevVote));

    const { ok, data } = await api("/api/vote", {
      method: "POST",
      body: JSON.stringify({ targetType: "post", targetId: postId, value }),
    });
    if (ok && data) {
      setVote(data.value);
      if (typeof data.score === "number") setScore(data.score);
    } else {
      setVote(prevVote);
      setScore(prevScore);
    }
    setBusy(false);
  }

  async function share() {
    const url = window.location.origin + permalink;
    try {
      if (navigator.share) {
        await navigator.share({ url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareLabel("コピー済み");
      setTimeout(() => setShareLabel("共有"), 1600);
    } catch {
      /* キャンセル時は何もしない */
    }
  }

  async function toggleSave() {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    if (savingBm) return;
    setSavingBm(true);
    const prev = saved;
    setSaved(!prev);
    const { ok, data } = await api(`/api/saved/post/${postId}`, { method: "POST" });
    if (ok && typeof data?.saved === "boolean") setSaved(data.saved);
    else setSaved(prev);
    setSavingBm(false);
  }

  const fmt = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);

  return (
    <div class="actionbar">
      <div class={`votepill ${vote === 1 ? "is-up" : vote === -1 ? "is-down" : ""}`}>
        <button
          type="button"
          class="votepill__btn"
          onClick={() => cast(1)}
          aria-label="上に投票"
          aria-pressed={vote === 1}
          disabled={busy}
        >
          <ArrowBigUp size={19} fill={vote === 1 ? "currentColor" : "none"} />
        </button>
        <span class="votepill__score">{fmt(score)}</span>
        <button
          type="button"
          class="votepill__btn"
          onClick={() => cast(-1)}
          aria-label="下に投票"
          aria-pressed={vote === -1}
          disabled={busy}
        >
          <ArrowBigDown size={19} fill={vote === -1 ? "currentColor" : "none"} />
        </button>
      </div>

      <a class="action-chip" href={permalink} aria-label={`コメント ${commentCount} 件`}>
        <MessageSquare size={18} />
        <span>{fmt(commentCount)}</span>
      </a>

      <button type="button" class="action-chip" onClick={share} aria-label="共有">
        <Share2 size={18} />
        <span>{shareLabel}</span>
      </button>

      <button
        type="button"
        class={`action-chip action-chip--icon ${saved ? "is-active" : ""}`}
        onClick={toggleSave}
        aria-label={saved ? "保存済み" : "保存"}
        aria-pressed={saved}
        disabled={savingBm}
      >
        <Bookmark size={18} fill={saved ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
