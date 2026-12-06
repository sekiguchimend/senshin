import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../../lib/client";

interface Member {
  userId: string;
  username: string;
  image: string | null;
  role: string;
}

interface Props {
  slug: string;
  value: string;
  onChange: (username: string) => void;
  placeholder?: string;
  required?: boolean;
}

// グループメンバーをサジェスト検索できる入力欄。BAN/モデレーター追加で使用。
export default function MemberSuggestInput({ slug, value, onChange, placeholder, required }: Props) {
  const [items, setItems] = useState<Member[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    const q = value.trim();
    const id = ++seq.current;
    const t = setTimeout(async () => {
      const { ok, data } = await api<{ members: Member[] }>(
        `/api/communities/${slug}/members?q=${encodeURIComponent(q)}`,
      );
      if (id !== seq.current) return; // 古いレスポンスは破棄
      if (ok) setItems(data?.members ?? []);
    }, 180);
    return () => clearTimeout(t);
  }, [value, slug]);

  function pick(m: Member) {
    onChange(m.username);
    setOpen(false);
    setActive(-1);
  }

  return (
    <div class="msuggest" ref={rootRef}>
      <input
        class="msuggest__input"
        value={value}
        placeholder={placeholder}
        required={required}
        autocomplete="off"
        onInput={(e) => { onChange((e.target as HTMLInputElement).value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || items.length === 0) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(items[active]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && items.length > 0 && (
        <div class="msuggest__pop" role="listbox">
          {items.map((m, i) => (
            <button
              type="button"
              key={m.userId}
              role="option"
              aria-selected={i === active}
              class={`msuggest__opt ${i === active ? "is-active" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); pick(m); }}
              onMouseEnter={() => setActive(i)}
            >
              <span class="msuggest__avatar avatar">
                {m.image ? <img src={m.image} alt="" /> : <span aria-hidden="true">{(m.username || "?").charAt(0)}</span>}
              </span>
              <span class="msuggest__name">@{m.username}</span>
              {m.role === "moderator" && <span class="msuggest__role">モデレーター</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
