import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import { ExternalLink, X, ChevronLeft, ArrowUp } from "lucide-preact";
import { api } from "../lib/client";

interface Conversation {
  username: string;
  name: string | null;
  image: string | null;
  lastMessageText: string | null;
  lastMessageAt: number | string | null;
  lastFromMe: boolean;
  unread: number;
}
interface Peer {
  username: string;
  name: string | null;
  image: string | null;
}
interface Msg {
  id: string;
  body: string;
  fromMe: boolean;
  createdAt: number | string;
  isRead?: boolean;
}
interface Props {
  initialUsername: string | null;
  variant?: "page" | "popup";
  onClose?: () => void;
}

function ms(v: number | string | null | undefined): number {
  if (v == null) return 0;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}
function timeLabel(v: number | string): string {
  return new Date(ms(v)).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}
function relLabel(v: number | string | null | undefined): string {
  const t = ms(v);
  if (!t) return "";
  const diff = Date.now() - t;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "今";
  if (m < 60) return `${m}分`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}日`;
  return new Date(t).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
}

function Avatar({ src, name, size }: { src: string | null; name: string; size: number }) {
  const initial = (name ?? "?").trim().charAt(0) || "?";
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(11, Math.round(size * 0.4))}px` };
  return (
    <span class="avatar" style={style}>
      {src ? <img src={src} alt={name} loading="lazy" /> : <span aria-hidden="true">{initial}</span>}
    </span>
  );
}

export default function Messenger({ initialUsername, variant = "page", onClose }: Props) {
  const routing = variant === "page"; // popup は URL を変えない
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [convSort, setConvSort] = useState<"recent" | "unread">("recent");
  const [active, setActive] = useState<string | null>(initialUsername);
  const [peer, setPeer] = useState<Peer | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [blocked, setBlocked] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const seen = useRef<Set<string>>(new Set());
  const activeRef = useRef<string | null>(active);
  activeRef.current = active;
  const lastAtRef = useRef<string | null>(null); // 開いているスレッドの最新メッセージ時刻（差分ポーリング用）
  const lastConvAt = useRef(0); // 会話一覧を最後に取得した時刻（毎回の全件復号を避ける）

  // 入力の内容に応じて縦幅を自動調整（複数行で伸び、上限で内部スクロール）
  const autosize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, []);
  useEffect(() => { autosize(); }, [text, active, autosize]);

  // Enter=送信 / Shift+Enter=改行。IME変換中のEnterは送信しない。
  function onComposerKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send(e);
    }
  }

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const loadConversations = useCallback(async () => {
    const { ok, data } = await api<{ conversations: Conversation[] }>("/api/messages");
    if (ok && data?.conversations) setConversations(data.conversations);
  }, []);

  const loadThread = useCallback(
    async (username: string, opts: { showLoading?: boolean } = {}) => {
      if (opts.showLoading) setLoadingThread(true);
      const { ok, data } = await api<{ peer: Peer; blocked: boolean; messages: Msg[] }>(
        `/api/messages/${encodeURIComponent(username)}`,
      );
      if (activeRef.current !== username) return;
      if (ok && data) {
        setPeer(data.peer);
        setBlocked(!!data.blocked);
        const incoming = data.messages ?? [];
        seen.current = new Set(incoming.map((m) => m.id));
        lastAtRef.current = incoming.length ? incoming[incoming.length - 1].createdAt : null;
        setMessages(incoming);
        requestAnimationFrame(scrollToBottom);
        setConversations((prev) =>
          prev.map((c) => (c.username === username ? { ...c, unread: 0 } : c)),
        );
        // 既読化は副作用のため POST（GETの副作用を排除）
        void api(`/api/messages/${encodeURIComponent(username)}/read`, { method: "POST" });
      }
      if (opts.showLoading) setLoadingThread(false);
    },
    [scrollToBottom],
  );

  const openConversation = useCallback(
    (username: string) => {
      if (routing) history.pushState({ username }, "", `/messages/${encodeURIComponent(username)}`);
      setActive(username);
      setPeer(null);
      setMessages([]);
      setBlocked(false);
      setError("");
      setText("");
      void loadThread(username, { showLoading: true });
    },
    [loadThread, routing],
  );

  const backToList = useCallback(() => {
    if (routing) history.pushState({ username: null }, "", "/messages");
    setActive(null);
    setPeer(null);
    setMessages([]);
  }, [routing]);

  useEffect(() => {
    lastConvAt.current = Date.now();
    void loadConversations();
    if (initialUsername) void loadThread(initialUsername, { showLoading: true });
  }, []);

  useEffect(() => {
    if (!routing) return;
    const onPop = () => {
      const m = location.pathname.match(/^\/messages\/([^/]+)/);
      const username = m ? decodeURIComponent(m[1]) : null;
      setActive(username);
      if (username) void loadThread(username, { showLoading: true });
      else {
        setPeer(null);
        setMessages([]);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [loadThread, routing]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const BASE = 4000;
    const MAX = 20000;
    let delay = BASE;

    const schedule = (d: number) => {
      if (stopped) return;
      timer = setTimeout(run, d);
    };

    async function run() {
      if (stopped) return;
      // 非表示タブでは通信しない（バックグラウンドのポーリングを止める）。復帰時に即更新。
      if (typeof document !== "undefined" && document.hidden) {
        schedule(MAX);
        return;
      }
      const username = activeRef.current;
      let gotFresh = false;
      if (username && !blocked) {
        // 差分のみ取得（毎回全件を再取得・再復号しない）。初回取得後は after で絞る。
        const q = lastAtRef.current ? `?after=${encodeURIComponent(lastAtRef.current)}` : "";
        const { ok, data } = await api<{ messages: Msg[]; blocked: boolean }>(
          `/api/messages/${encodeURIComponent(username)}${q}`,
        );
        if (!stopped && ok && data && activeRef.current === username) {
          if (data.blocked) setBlocked(true);
          const fresh = (data.messages ?? []).filter((m) => !seen.current.has(m.id));
          if (fresh.length) {
            gotFresh = true;
            fresh.forEach((m) => seen.current.add(m.id));
            lastAtRef.current = fresh[fresh.length - 1].createdAt;
            setMessages((prev) => [...prev, ...fresh]);
            requestAnimationFrame(scrollToBottom);
            // 表示中スレッドに新着が来たら既読化（相手からの受信があるときのみ）
            if (fresh.some((m) => !m.fromMe)) {
              void api(`/api/messages/${encodeURIComponent(username)}/read`, { method: "POST" });
            }
          }
        }
      }
      // 一覧は毎回全件復号すると重い。新着があった時 or 20秒ごとだけ更新する。
      const nowMs = Date.now();
      if (gotFresh || nowMs - lastConvAt.current > 20000) {
        lastConvAt.current = nowMs;
        void loadConversations();
      }
      // 新着ありなら間隔リセット、無ければ徐々に延ばす（アイドルバックオフ: 4s→最大20s）
      delay = gotFresh ? BASE : Math.min(MAX, Math.round(delay * 1.5));
      schedule(delay);
    }

    // タブ復帰で即時更新＋間隔リセット（戻ってすぐ最新に）
    const onVisible = () => {
      if (document.hidden) return;
      delay = BASE;
      if (timer) clearTimeout(timer);
      void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    schedule(delay);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [blocked, loadConversations, scrollToBottom]);

  async function send(e: Event) {
    e.preventDefault();
    const body = text.trim();
    const username = active;
    if (!body || sending || !username) return;
    setSending(true);
    setError("");
    const { ok, data } = await api<{ message: Msg; error?: string }>(
      `/api/messages/${encodeURIComponent(username)}`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
    if (ok && data?.message) {
      seen.current.add(data.message.id);
      lastAtRef.current = data.message.createdAt;
      setMessages((prev) => [...prev, data.message]);
      setText("");
      requestAnimationFrame(scrollToBottom);
      setConversations((prev) => {
        const rest = prev.filter((c) => c.username !== username);
        const existing = prev.find((c) => c.username === username);
        const entry: Conversation = existing
          ? { ...existing, lastMessageText: body, lastMessageAt: Date.now(), lastFromMe: true, unread: 0 }
          : {
              username,
              name: peer?.name ?? username,
              image: peer?.image ?? null,
              lastMessageText: body,
              lastMessageAt: Date.now(),
              lastFromMe: true,
              unread: 0,
            };
        return [entry, ...rest];
      });
    } else {
      setError(data?.error ?? "送信に失敗しました");
      if (data?.error && /送れません/.test(data.error)) setBlocked(true);
    }
    setSending(false);
  }

  const peerName = peer?.name ?? peer?.username ?? active ?? "";
  const isPopup = variant === "popup";

  // 会話一覧の並び替え: 新着（最終メッセージ時刻）/ 未読（未読を上に、次に新着）
  const sortedConvs = [...conversations].sort((a, b) =>
    convSort === "unread"
      ? (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0) || ms(b.lastMessageAt) - ms(a.lastMessageAt)
      : ms(b.lastMessageAt) - ms(a.lastMessageAt),
  );

  return (
    <div class={`dm-app dm-app--${variant} ${active ? "dm-app--open" : ""}`}>
      {/* 左: 会話一覧 */}
      <aside class="dm-sidebar">
        <header class="dm-sidebar__head">
          <div class="board-sort dm-sidebar__sort" role="tablist" aria-label="会話の並び替え">
            <button type="button" role="tab" aria-selected={convSort === "recent"} class={convSort === "recent" ? "is-active" : ""} onClick={() => setConvSort("recent")}>新着</button>
            <button type="button" role="tab" aria-selected={convSort === "unread"} class={convSort === "unread" ? "is-active" : ""} onClick={() => setConvSort("unread")}>未読</button>
          </div>
          {isPopup && (
            <div class="dm-chrome">
              <a href="/messages" class="dm-icon-btn" aria-label="全画面で開く" title="全画面で開く"><ExternalLink size={17} /></a>
              <button type="button" class="dm-icon-btn" onClick={onClose} aria-label="閉じる" title="閉じる"><X size={18} /></button>
            </div>
          )}
        </header>
        <div class="dm-sidebar__list">
          {sortedConvs.length === 0 ? (
            <div class="dm-sidebar__empty">
              <img class="illu" src="/illustrations/no-messages.svg" alt="" width={168} loading="lazy" />
              <p>まだ会話がありません。<br />プロフィールの「メッセージ」から始めましょう。</p>
            </div>
          ) : (
            sortedConvs.map((c) => (
              <button
                key={c.username}
                type="button"
                class={`dm-conv ${c.username === active ? "is-active" : ""} ${c.unread > 0 ? "is-unread" : ""}`}
                onClick={() => openConversation(c.username)}
              >
                <Avatar src={c.image} name={c.name ?? c.username} size={46} />
                <span class="dm-conv__main">
                  <span class="dm-conv__top">
                    <span class="dm-conv__name">{c.name ?? c.username}</span>
                    <span class="dm-conv__time">{relLabel(c.lastMessageAt)}</span>
                  </span>
                  <span class="dm-conv__preview">
                    {c.lastFromMe && <span class="dm-conv__you">自分: </span>}
                    {c.lastMessageText ?? ""}
                  </span>
                </span>
                {c.unread > 0 && <span class="dm-conv__badge">{c.unread > 9 ? "9+" : c.unread}</span>}
              </button>
            ))
          )}
        </div>
      </aside>

      {/* 右: スレッド */}
      <section class="dm-main">
        {!active ? (
          <div class="dm-main__placeholder">
            <img class="illu" src="/illustrations/select-conversation.svg" alt="" width={300} loading="lazy" />
            <p class="dm-main__ph-title">メッセージを選択</p>
            <p class="dm-main__ph-sub">左の一覧から会話を選ぶと、ここに表示されます。</p>
          </div>
        ) : (
          <>
            <header class="dm-head">
              <button type="button" class="dm-head__back" onClick={backToList} aria-label="一覧へ戻る">
                <ChevronLeft size={20} />
              </button>
              <a href={`/u/${active}`} class="dm-head__peer">
                <Avatar src={peer?.image ?? null} name={peerName} size={38} />
                <span class="dm-head__id">
                  <span class="dm-head__name">{peerName}</span>
                  <span class="dm-head__handle">@{active}</span>
                </span>
              </a>
              {isPopup && (
                <div class="dm-chrome dm-chrome--thread">
                  <a href={`/messages/${active}`} class="dm-icon-btn" aria-label="全画面で開く" title="全画面で開く"><ExternalLink size={17} /></a>
                  <button type="button" class="dm-icon-btn" onClick={onClose} aria-label="閉じる" title="閉じる"><X size={18} /></button>
                </div>
              )}
            </header>

            <div class="dm-thread__list" ref={listRef}>
              {loadingThread ? (
                <p class="dm-thread__empty">読み込み中…</p>
              ) : messages.length === 0 ? (
                <p class="dm-thread__empty">まだメッセージはありません。最初の一言を送ってみよう。</p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} class={`dm-bubble ${m.fromMe ? "is-me" : "is-them"}`}>
                    <div class="dm-bubble__body">{m.body}</div>
                    <div class="dm-bubble__time">{timeLabel(m.createdAt)}</div>
                  </div>
                ))
              )}
            </div>

            {blocked ? (
              <div class="dm-thread__blocked">このユーザーとはメッセージのやり取りができません。</div>
            ) : (
              <form class="dm-composer" onSubmit={send}>
                {error && <span class="error dm-composer__error">{error}</span>}
                <div class="dm-composer__field">
                  <textarea
                    ref={inputRef}
                    class="dm-composer__input"
                    value={text}
                    rows={1}
                    onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
                    onKeyDown={onComposerKeyDown}
                    placeholder="メッセージを入力…"
                    maxLength={4000}
                  />
                  {text.trim() && (
                    <button class="dm-composer__send" type="submit" disabled={sending} aria-label="送信">
                      <ArrowUp size={18} />
                    </button>
                  )}
                </div>
              </form>
            )}
          </>
        )}
      </section>
    </div>
  );
}
