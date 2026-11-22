import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import { Search, Hash, FileText, CornerDownLeft } from "lucide-preact";
import { api } from "../lib/client";

interface CommunityHit { slug: string; title: string; memberCount: number }
interface UserHit { username: string; name: string | null; image: string | null }
interface PostHit { id: string; title: string; communitySlug: string }
interface Suggestions { communities: CommunityHit[]; users: UserHit[]; posts: PostHit[] }
interface Props { value?: string; placeholder?: string; autofocus?: boolean }

type Item =
  | { kind: "query"; label: string; href: string }
  | { kind: "community"; label: string; sub: string; href: string }
  | { kind: "user"; label: string; sub: string; image: string | null; href: string }
  | { kind: "post"; label: string; sub: string; href: string };

const EMPTY: Suggestions = { communities: [], users: [], posts: [] };

function Avatar({ src, name }: { src: string | null; name: string }) {
  const initial = (name ?? "?").trim().charAt(0) || "?";
  return (
    <span class="avatar sgst__avatar">
      {src ? <img src={src} alt="" loading="lazy" /> : <span aria-hidden="true">{initial}</span>}
    </span>
  );
}

export default function SearchSuggest({ value = "", placeholder = "グループや投稿を検索…", autofocus = false }: Props) {
  const [text, setText] = useState(value);
  const [sug, setSug] = useState<Suggestions>(EMPTY);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = (href: string) => { window.location.href = href; };
  const submit = (q: string) => { if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`); };

  // フラットなアイテム列（キーボード操作・表示の共通化）
  const items: Item[] = [];
  const t = text.trim();
  if (t) items.push({ kind: "query", label: t, href: `/search?q=${encodeURIComponent(t)}` });
  for (const c of sug.communities)
    items.push({ kind: "community", label: c.title, sub: `g/${c.slug} · ${c.memberCount}人`, href: `/g/${c.slug}` });
  for (const u of sug.users)
    items.push({ kind: "user", label: u.name ?? u.username, sub: `@${u.username}`, image: u.image, href: `/u/${u.username}` });
  for (const p of sug.posts)
    items.push({ kind: "post", label: p.title, sub: `g/${p.communitySlug}`, href: `/g/${p.communitySlug}/${p.id}` });

  const fetchSug = useCallback(async (q: string) => {
    if (!q.trim()) { setSug(EMPTY); setLoading(false); return; }
    setLoading(true);
    const { ok, data } = await api<Suggestions>(`/api/search/suggest?q=${encodeURIComponent(q.trim())}`);
    if (ok && data) setSug(data);
    setLoading(false);
  }, []);

  function onInput(e: Event) {
    const v = (e.target as HTMLInputElement).value;
    setText(v);
    setOpen(true);
    setActive(-1);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fetchSug(v), 180);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && items[active]) go(items[active].href);
      else submit(text);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  }

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const showPanel = open && (loading || items.length > 0);

  return (
    <div class="sgst" ref={rootRef}>
      <form
        class="sgst__bar"
        role="search"
        onSubmit={(e) => { e.preventDefault(); if (active >= 0 && items[active]) go(items[active].href); else submit(text); }}
      >
        <Search size={20} class="sgst__icon" aria-hidden="true" />
        <input
          class="sgst__input"
          type="search"
          name="q"
          value={text}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          aria-label="検索"
          autocomplete="off"
          // @ts-ignore preact lowercases attr
          autofocus={autofocus}
        />
        <button class="sgst__go" type="submit" aria-label="検索する">
          <CornerDownLeft size={16} />
        </button>
      </form>

      {showPanel && (
        <div class="sgst__panel" role="listbox">
          {items.map((it, i) => (
            <button
              key={`${it.kind}-${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              class={`sgst__item ${i === active ? "is-active" : ""} ${it.kind === "query" ? "sgst__item--query" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); go(it.href); }}
            >
              <span class="sgst__lead">
                {it.kind === "query" && <Search size={18} />}
                {it.kind === "community" && <span class="sgst__hash"><Hash size={18} /></span>}
                {it.kind === "user" && <Avatar src={(it as any).image} name={it.label} />}
                {it.kind === "post" && <FileText size={18} />}
              </span>
              <span class="sgst__body">
                <span class="sgst__label">
                  {it.kind === "query" ? <>「{it.label}」で検索</> : it.label}
                </span>
                {it.kind !== "query" && <span class="sgst__sub">{(it as any).sub}</span>}
              </span>
              {it.kind !== "query" && <span class="sgst__tag">{it.kind === "community" ? "グループ" : it.kind === "user" ? "ユーザー" : "投稿"}</span>}
            </button>
          ))}
          {loading && items.length === 0 && <div class="sgst__loading">検索中…</div>}
        </div>
      )}
    </div>
  );
}
