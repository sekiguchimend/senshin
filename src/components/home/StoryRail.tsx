import { useRef, useState, useEffect, useCallback } from "preact/hooks";
import { ChevronLeft, ChevronRight, X, Pause, Play } from "lucide-preact";
import { api } from "../../lib/client";

interface StoryAuthor {
  username: string;
  name: string;
  image?: string | null;
  hasStory?: boolean;
  isSelf?: boolean;
}
interface StoryContent {
  id: string;
  imageUrl: string | null;
  caption: string | null;
}
interface Props {
  items: StoryAuthor[];
}

const DURATION = 5000; // 1枚あたりの表示時間(ms)

function Avatar({ src, name, size }: { src?: string | null; name: string; size: number }) {
  const initial = (name || "?").trim().charAt(0) || "?";
  return (
    <span class="avatar" style={`width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px`}>
      {src ? <img src={src} alt="" loading="lazy" /> : <span aria-hidden="true">{initial}</span>}
    </span>
  );
}

export default function StoryRail({ items }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<{ author: StoryAuthor; items: StoryContent[] } | null>(null);
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const progressRef = useRef(0); // 一時停止からの再開用に現在の進捗を保持

  function scrollRight() {
    trackRef.current?.scrollBy({ left: 240, behavior: "smooth" });
  }
  function scrollLeft() {
    trackRef.current?.scrollBy({ left: -240, behavior: "smooth" });
  }

  const close = useCallback(() => {
    setViewer(null);
    setIdx(0);
    setProgress(0);
    progressRef.current = 0;
    setPaused(false);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const openStory = useCallback(async (author: StoryAuthor) => {
    const { ok, data } = await api<{ items: StoryContent[] }>(`/api/stories/${encodeURIComponent(author.username)}`);
    if (ok && data && data.items.length) {
      setViewer({ author, items: data.items });
      setIdx(0);
      setProgress(0);
      progressRef.current = 0;
      setPaused(false);
    }
  }, []);

  const next = useCallback(() => {
    setIdx((i) => {
      if (!viewer) return i;
      if (i + 1 >= viewer.items.length) {
        close();
        return i;
      }
      setProgress(0);
      progressRef.current = 0;
      return i + 1;
    });
  }, [viewer, close]);

  const prev = useCallback(() => {
    setIdx((i) => {
      setProgress(0);
      progressRef.current = 0;
      return Math.max(0, i - 1);
    });
  }, []);

  // 自動送り（progress を進める）。一時停止中は止め、再開時は現在の進捗から続ける
  useEffect(() => {
    if (!viewer || paused) return;
    startRef.current = performance.now() - progressRef.current * DURATION;
    const tick = (t: number) => {
      const p = Math.min(1, (t - startRef.current) / DURATION);
      progressRef.current = p;
      setProgress(p);
      if (p >= 1) next();
      else rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [viewer, idx, next, paused]);

  // キーボード操作・背面スクロールロック
  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [viewer, next, prev, close]);

  const cur = viewer?.items[idx] ?? null;

  return (
    <div class="story-rail">
      <div class="story-track" ref={trackRef}>
        {items.map((it) => {
          const ring = it.hasStory ? "story__ring" : "story__ring story__ring--plain";
          const label = it.isSelf ? "あなた" : it.name || it.username;
          if (it.hasStory) {
            return (
              <button type="button" class="story" key={it.username} onClick={() => openStory(it)} aria-label={`${label} のストーリー`}>
                <span class={ring}>
                  <Avatar src={it.image} name={it.name || it.username} size={56} />
                </span>
                <span class="story__name">{label}</span>
              </button>
            );
          }
          return (
            <a class="story" href={`/u/${it.username}`} key={it.username} aria-label={it.name || it.username}>
              <span class={ring}>
                <Avatar src={it.image} name={it.name || it.username} size={56} />
              </span>
              <span class="story__name">{label}</span>
            </a>
          );
        })}
      </div>

      {items.length > 5 && (
        <>
          <button type="button" class="story-nav story-nav--left" onClick={scrollLeft} aria-label="前を表示">
            <ChevronLeft size={16} />
          </button>
          <button type="button" class="story-nav story-nav--right" onClick={scrollRight} aria-label="次を表示">
            <ChevronRight size={16} />
          </button>
        </>
      )}

      {viewer && cur && (
        <div class="storyview" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div class="storyview__card">
            <div class="storyview__bars">
              {viewer.items.map((_, i) => (
                <span class="storyview__bar" key={i}>
                  <span
                    class="storyview__barfill"
                    style={`width:${i < idx ? 100 : i === idx ? progress * 100 : 0}%`}
                  />
                </span>
              ))}
            </div>

            <header class="storyview__head">
              <a href={`/u/${viewer.author.username}`} class="storyview__user">
                <Avatar src={viewer.author.image} name={viewer.author.name || viewer.author.username} size={34} />
                <span class="storyview__name">{viewer.author.isSelf ? "あなた" : viewer.author.name || viewer.author.username}</span>
              </a>
              <button type="button" class="storyview__pause" onClick={() => setPaused((p) => !p)} aria-label={paused ? "再生" : "一時停止"}>
                {paused ? <Play size={20} /> : <Pause size={20} />}
              </button>
              <button type="button" class="storyview__close" onClick={close} aria-label="閉じる"><X size={22} /></button>
            </header>

            <div class="storyview__stage">
              {cur.imageUrl ? (
                <img class="storyview__img" src={cur.imageUrl} alt="" />
              ) : (
                <div class="storyview__text">{cur.caption}</div>
              )}
              {cur.imageUrl && cur.caption && <div class="storyview__caption">{cur.caption}</div>}

              <button type="button" class="storyview__zone storyview__zone--prev" onClick={prev} aria-label="前へ" />
              <button type="button" class="storyview__zone storyview__zone--next" onClick={next} aria-label="次へ" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
