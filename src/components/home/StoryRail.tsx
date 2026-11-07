import { useRef } from "preact/hooks";
import { ChevronRight } from "lucide-preact";

interface StoryItem {
  username: string;
  name: string;
  image?: string | null;
}
interface Props {
  items: StoryItem[];
}

// 「おすすめ」の横スクロールアバター列。各アバターはプロフィールへのリンク。
// 右端のナビはスクロール操作（JS アクション）なので <button>。
export default function StoryRail({ items }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);

  function scrollRight() {
    trackRef.current?.scrollBy({ left: 220, behavior: "smooth" });
  }

  return (
    <div class="story-rail">
      <div class="story-track" ref={trackRef}>
        {items.map((it) => {
          const initial = (it.name || it.username || "?").trim().charAt(0) || "?";
          return (
            <a class="story" href={`/u/${it.username}`} key={it.username} aria-label={it.name || it.username}>
              <span class="story__ring">
                <span class="avatar" style="width:56px;height:56px;font-size:22px">
                  {it.image ? (
                    <img src={it.image} alt="" loading="lazy" />
                  ) : (
                    <span aria-hidden="true">{initial}</span>
                  )}
                </span>
              </span>
              <span class="story__name">{it.name || it.username}</span>
            </a>
          );
        })}
      </div>
      {items.length > 5 && (
        <button type="button" class="story-nav" onClick={scrollRight} aria-label="次を表示">
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
}
