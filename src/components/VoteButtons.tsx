import { useState } from "preact/hooks";
import { api } from "../lib/client";

interface Props {
  targetType: "post" | "comment";
  targetId: string;
  initialScore: number;
  initialVote: number; // -1 | 0 | 1
  loggedIn: boolean;
}

export default function VoteButtons({
  targetType,
  targetId,
  initialScore,
  initialVote,
  loggedIn,
}: Props) {
  const [score, setScore] = useState(initialScore);
  const [vote, setVote] = useState(initialVote);
  const [busy, setBusy] = useState(false);

  async function cast(value: 1 | -1) {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    if (busy) return;
    setBusy(true);

    // 楽観的更新
    const prevVote = vote;
    const prevScore = score;
    const next = prevVote === value ? 0 : value;
    setVote(next);
    setScore(prevScore + (next - prevVote));

    const { ok, data } = await api("/api/vote", {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, value }),
    });
    if (ok && data) {
      setVote(data.value);
      if (typeof data.score === "number") setScore(data.score);
    } else {
      // 失敗したらロールバック
      setVote(prevVote);
      setScore(prevScore);
    }
    setBusy(false);
  }

  return (
    <div class="vote">
      <button
        class={vote === 1 ? "active-up" : ""}
        onClick={() => cast(1)}
        aria-label="アップ投票"
      >
        ▲
      </button>
      <span class="score">{score}</span>
      <button
        class={vote === -1 ? "active-down" : ""}
        onClick={() => cast(-1)}
        aria-label="ダウン投票"
      >
        ▼
      </button>
    </div>
  );
}
