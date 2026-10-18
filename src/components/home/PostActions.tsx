import { useState } from "preact/hooks";
import { Heart, MessageCircle, Share2, Bookmark } from "lucide-preact";
import { api } from "../../lib/client";

interface Props {
  postId: string;
  permalink: string;
  initialScore: number;
  initialVote: number; // -1 | 0 | 1
  commentCount: number;
  loggedIn: boolean;
}

// アイコンは Lucide（lucide-preact）に統一。Astro 側 Icon.astro と同一セット。
// いいね = アップ投票。コメントは遷移なので <a>。共有は JS アクションなので <button>。
export default function PostActions({
  postId,
  permalink,
  initialScore,
  initialVote,
  commentCount,
  loggedIn,
}: Props) {
  const [score, setScore] = useState(initialScore);
  const [liked, setLiked] = useState(initialVote === 1);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [shareLabel, setShareLabel] = useState("共有");

  async function toggleLike() {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    if (busy) return;
    setBusy(true);
    const prevLiked = liked;
    const prevScore = score;
    const next = !prevLiked;
    setLiked(next);
    // 楽観的更新: いいね on → +1 / off → -1
    setScore(prevScore + (next ? 1 : -1));

    const { ok, data } = await api("/api/vote", {
      method: "POST",
      body: JSON.stringify({ targetType: "post", targetId: postId, value: 1 }),
    });
    if (ok && data) {
      setLiked(data.value === 1);
      if (typeof data.score === "number") setScore(data.score);
    } else {
      setLiked(prevLiked);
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
      /* ユーザーがキャンセル: 何もしない */
    }
  }

  return (
    <div class="post-actions">
      <button
        type="button"
        class={`count-action ${liked ? "is-active" : ""}`}
        onClick={toggleLike}
        aria-pressed={liked}
        aria-label="いいね"
        disabled={busy}
      >
        <Heart class="icon" size={20} fill={liked ? "currentColor" : "none"} />
        {score}
      </button>

      <a class="count-action" href={permalink} aria-label={`コメント ${commentCount} 件`}>
        <MessageCircle class="icon" size={20} />
        {commentCount}
      </a>

      <button type="button" class="count-action" onClick={share} aria-label="共有">
        <Share2 class="icon" size={20} />
        {shareLabel}
      </button>

      <span class="post-actions__spacer" />

      <button
        type="button"
        class={`icon-btn ${saved ? "is-active" : ""}`}
        onClick={() => setSaved((s) => !s)}
        aria-pressed={saved}
        aria-label={saved ? "保存済み" : "保存"}
      >
        <Bookmark class="icon" size={20} fill={saved ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
