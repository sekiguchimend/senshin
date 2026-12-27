import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import { ExternalLink, X, ChevronLeft, ArrowUp, ImagePlus, Loader2 } from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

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
  imageUrl?: string | null; // 画像添付（任意）
  fromMe: boolean;
  createdAt: number | string;
  isRead?: boolean;
  pending?: boolean; // 楽観的送信中（サーバー確定前）
  failed?: boolean;  // 送信失敗
}
interface ThreadData {
  peer: Peer;
  blocked: boolean;
  messages: Msg[];
  peerReadAt: number | string | null;
}
interface Props {
  initialUsername: string | null;
  variant?: "page" | "popup";
  onClose?: () => void;
  initialThread?: ThreadData | null; // SSR で用意した初回スレッド（スピナーを出さず即描画）
  initialConversations?: Conversation[]; // SSR で用意した受信箱（スピナーを出さず即描画）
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

// 会話を既読化し、既読状態が変わったことを全UIへ即通知する。
// MessagesNav（ヘッダのバッジ）が listen して即座に未読数を取り直す（30秒ポーリング待ちを無くす）。
function markConversationRead(username: string) {
  void api(`/api/messages/${encodeURIComponent(username)}/read`, { method: "POST" }).then(() => {
    try { window.dispatchEvent(new CustomEvent("dm:read")); } catch {}
  });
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

export default function Messenger({ initialUsername, variant = "page", onClose, initialThread = null, initialConversations }: Props) {
  const routing = variant === "page"; // popup は URL を変えない
  const [conversations, setConversations] = useState<Conversation[]>(initialConversations ?? []);
  const [convSort, setConvSort] = useState<"recent" | "unread">("recent");
  const [active, setActive] = useState<string | null>(initialUsername);
  // SSR で初回スレッドを受け取っている場合は state を最初から埋めて、初回ペイントで即描画する。
  const seed = initialThread && initialUsername ? initialThread : null;
  const [peer, setPeer] = useState<Peer | null>(seed?.peer ?? null);
  const [messages, setMessages] = useState<Msg[]>(seed?.messages ?? []);
  const [peerReadAt, setPeerReadAt] = useState<number | string | null>(seed?.peerReadAt ?? null); // 相手が自分の送信を既読にした最新時刻
  const [blocked, setBlocked] = useState(!!seed?.blocked);
  const [loadingThread, setLoadingThread] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [attachment, setAttachment] = useState<{ key: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const seen = useRef<Set<string>>(new Set());
  const activeRef = useRef<string | null>(active);
  activeRef.current = active;
  const lastAtRef = useRef<number | string | null>(null); // 開いているスレッドの最新メッセージ時刻（差分ポーリング用）
  const lastConvAt = useRef(0); // 会話一覧を最後に取得した時刻（毎回の全件復号を避ける）
  // 会話ごとのメッセージ・キャッシュ。再度開いたとき即表示するためメモリに保持する。
  const threadCache = useRef<Map<string, ThreadData>>(new Map());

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

  // スレッドを裏で取得してキャッシュに入れておく（表示は変えない）。
  // 他SNS同様、タップ時にはもう手元にある状態にして「開いた瞬間に表示」を実現する。
  const prefetchThread = useCallback(async (username: string) => {
    if (threadCache.current.has(username)) return;
    const { ok, data } = await api<ThreadData>(`/api/messages/${encodeURIComponent(username)}`);
    if (ok && data) threadCache.current.set(username, data);
  }, []);

  const loadConversations = useCallback(async () => {
    const { ok, data } = await api<{ conversations: Conversation[] }>("/api/messages");
    if (ok && data?.conversations) {
      setConversations(data.conversations);
      // 受信箱を開いた直後に上位数件のスレッドを先読み → タップで即表示。
      data.conversations.slice(0, 5).forEach((conv) => void prefetchThread(conv.username));
    }
  }, [prefetchThread]);

  // スレッドデータを state・キャッシュ・ポーリング基準に反映する。
  const applyThread = useCallback(
    (username: string, data: ThreadData) => {
      threadCache.current.set(username, data);
      if (activeRef.current !== username) return;
      setPeer(data.peer);
      setBlocked(!!data.blocked);
      setPeerReadAt(data.peerReadAt ?? null);
      const incoming = data.messages ?? [];
      seen.current = new Set(incoming.map((m) => m.id));
      lastAtRef.current = incoming.length ? incoming[incoming.length - 1].createdAt : null;
      setMessages(incoming);
      requestAnimationFrame(scrollToBottom);
      setConversations((prev) => prev.map((c) => (c.username === username ? { ...c, unread: 0 } : c)));
      // 既読化は副作用のため POST（GETの副作用を排除）。全UIへ即通知も行う。
      markConversationRead(username);
    },
    [scrollToBottom],
  );

  const loadThread = useCallback(
    async (username: string, opts: { showLoading?: boolean } = {}) => {
      // キャッシュがあれば即表示し、スピナーは出さない（裏で最新化する）。
      const cached = threadCache.current.get(username);
      if (cached) applyThread(username, cached);
      if (opts.showLoading && !cached) setLoadingThread(true);
      const { ok, data } = await api<ThreadData>(`/api/messages/${encodeURIComponent(username)}`);
      if (activeRef.current !== username) return;
      if (ok && data) applyThread(username, data);
      if (opts.showLoading && !cached) setLoadingThread(false);
    },
    [applyThread],
  );

  const openConversation = useCallback(
    (username: string) => {
      if (routing) history.pushState({ username }, "", `/messages/${encodeURIComponent(username)}`);
      const conv = conversations.find((c) => c.username === username);
      const cached = threadCache.current.get(username);
      setActive(username);
      // ヘッダーは会話一覧の情報で即描画（空ヘッダーを挟まない）。本文はキャッシュがあれば即表示。
      setPeer(cached?.peer ?? (conv ? { username: conv.username, name: conv.name, image: conv.image } : null));
      setMessages(cached?.messages ?? []);
      setPeerReadAt(cached?.peerReadAt ?? null);
      setBlocked(!!cached?.blocked);
      setError("");
      setText("");
      setAttachment(null);
      setUploading(false);
      void loadThread(username, { showLoading: true });
    },
    [loadThread, routing, conversations],
  );

  const backToList = useCallback(() => {
    if (routing) history.pushState({ username: null }, "", "/messages");
    setActive(null);
    setPeer(null);
    setMessages([]);
    setPeerReadAt(null);
  }, [routing]);

  useEffect(() => {
    lastConvAt.current = Date.now();
    if (initialConversations !== undefined) {
      // SSR 済み受信箱: 即描画済みなので再取得せず、上位スレッドだけ先読み（一覧の更新はポーリングに任せる）。
      initialConversations.slice(0, 5).forEach((conv) => void prefetchThread(conv.username));
    } else {
      void loadConversations();
    }
    if (initialUsername) {
      if (seed) {
        // SSR 済み: state は初期化済み。キャッシュ・ポーリング基準・既読化をセットし、裏で最新化（スピナー無し）。
        threadCache.current.set(initialUsername, seed);
        seen.current = new Set(seed.messages.map((m) => m.id));
        lastAtRef.current = seed.messages.length ? seed.messages[seed.messages.length - 1].createdAt : null;
        requestAnimationFrame(scrollToBottom);
        markConversationRead(initialUsername);
        void loadThread(initialUsername, { showLoading: false });
      } else {
        void loadThread(initialUsername, { showLoading: true });
      }
    }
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
        const { ok, data } = await api<{ messages: Msg[]; blocked: boolean; peerReadAt: number | string | null }>(
          `/api/messages/${encodeURIComponent(username)}${q}`,
        );
        if (!stopped && ok && data && activeRef.current === username) {
          if (data.blocked) setBlocked(true);
          // 既読状態は差分取得でも常に返るので毎回反映（相手が後から読んだケースを拾う）
          if (data.peerReadAt !== undefined) setPeerReadAt(data.peerReadAt ?? null);
          const fresh = (data.messages ?? []).filter((m) => !seen.current.has(m.id));
          if (fresh.length) {
            gotFresh = true;
            fresh.forEach((m) => seen.current.add(m.id));
            lastAtRef.current = fresh[fresh.length - 1].createdAt;
            setMessages((prev) => [...prev, ...fresh]);
            requestAnimationFrame(scrollToBottom);
            // 表示中スレッドに新着が来たら既読化（相手からの受信があるときのみ）
            if (fresh.some((m) => !m.fromMe)) {
              markConversationRead(username);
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

  // ＋ボタンから画像を選択 → /api/upload にアップロードして添付として保持（送信は送信ボタンで）。
  async function onPickFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // 同じ画像を選び直せるようにリセット
    if (!file) return;
    const bad = checkImageFile(file);
    if (bad) { setError(bad); return; }
    setError("");
    setUploading(true);
    const form = new FormData();
    form.append("file", file);
    const { ok, data } = await api<{ key: string; url: string; error?: string }>("/api/upload", { method: "POST", body: form });
    setUploading(false);
    if (ok && data?.key && data?.url) setAttachment({ key: data.key, url: data.url });
    else setError(data?.error ?? "画像のアップロードに失敗しました");
  }

  async function send(e: Event) {
    e.preventDefault();
    const body = text.trim();
    const username = active;
    const att = attachment;
    if ((!body && !att) || !username || uploading) return;
    setError("");

    // 楽観的更新: サーバー応答を待たず即座に吹き出しを表示し、入力欄を空にする。
    // 他SNS同様に送信を一瞬で感じさせる。確定/失敗は応答で差し替える。
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: Msg = { id: tempId, body, imageUrl: att?.url ?? null, fromMe: true, createdAt: new Date().toISOString(), pending: true };
    setMessages((prev) => [...prev, optimistic]);
    setText("");
    setAttachment(null);
    requestAnimationFrame(scrollToBottom);
    // 受信箱プレビューも即時更新（先頭へ）。画像のみは「📷 画像」。
    const previewText = body || "📷 画像";
    setConversations((prev) => {
      const rest = prev.filter((c) => c.username !== username);
      const existing = prev.find((c) => c.username === username);
      const entry: Conversation = existing
        ? { ...existing, lastMessageText: previewText, lastMessageAt: Date.now(), lastFromMe: true, unread: 0 }
        : {
            username,
            name: peer?.name ?? username,
            image: peer?.image ?? null,
            lastMessageText: previewText,
            lastMessageAt: Date.now(),
            lastFromMe: true,
            unread: 0,
          };
      return [entry, ...rest];
    });

    const { ok, data } = await api<{ message: Msg; error?: string }>(
      `/api/messages/${encodeURIComponent(username)}`,
      { method: "POST", body: JSON.stringify({ body, imageKey: att?.key }) },
    );
    if (activeRef.current !== username) return; // 送信中に別スレッドへ移動した場合は反映しない
    if (ok && data?.message) {
      // 仮メッセージをサーバー確定版に差し替え
      seen.current.add(data.message.id);
      lastAtRef.current = data.message.createdAt;
      setMessages((prev) => prev.map((m) => (m.id === tempId ? data.message : m)));
    } else {
      // 失敗: 仮メッセージを失敗表示にし、入力内容と添付を復元
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, pending: false, failed: true } : m)));
      setText((t) => t || body);
      if (att) setAttachment(att);
      setError(data?.error ?? "送信に失敗しました");
      if (data?.error && /送れません/.test(data.error)) setBlocked(true);
    }
  }

  const peerName = peer?.name ?? peer?.username ?? active ?? "";
  const isPopup = variant === "popup";

  // 「既読」を表示する位置: 相手が既読にした時刻以前で、自分が送った最後のメッセージ。
  const readMarkMs = ms(peerReadAt);
  let lastReadIdx = -1;
  if (readMarkMs > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].fromMe && ms(messages[i].createdAt) <= readMarkMs) { lastReadIdx = i; break; }
    }
  }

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
                onPointerDown={() => void prefetchThread(c.username)}
                onMouseEnter={() => void prefetchThread(c.username)}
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
                // テキストの「読み込み中…」ではなく吹き出しのスケルトンを出す（体感速度を上げる）
                <div class="dm-skel" aria-hidden="true">
                  <span class="dm-skel__b is-them" style="width:58%"></span>
                  <span class="dm-skel__b is-me" style="width:44%"></span>
                  <span class="dm-skel__b is-them" style="width:66%"></span>
                  <span class="dm-skel__b is-me" style="width:38%"></span>
                  <span class="dm-skel__b is-them" style="width:50%"></span>
                </div>
              ) : messages.length === 0 ? (
                <p class="dm-thread__empty">まだメッセージはありません。最初の一言を送ってみよう。</p>
              ) : (
                messages.map((m, i) => (
                  <div
                    key={m.id}
                    class={`dm-bubble ${m.fromMe ? "is-me" : "is-them"} ${m.pending ? "is-pending" : ""} ${m.failed ? "is-failed" : ""}`}
                  >
                    {/* LINE 風: 時間・既読を吹き出しの内側（中央寄り）に下揃えで置く。
                        画像＋テキストは縦並びにまとめる（横並び回避）。 */}
                    <div class="dm-bubble__content">
                      {m.imageUrl && (
                        <a class="dm-bubble__img" href={m.imageUrl} target="_blank" rel="noopener noreferrer">
                          <img src={m.imageUrl} alt="" loading="lazy" />
                        </a>
                      )}
                      {m.body && <div class="dm-bubble__body">{m.body}</div>}
                    </div>
                    <div class="dm-bubble__meta">
                      {m.fromMe && i === lastReadIdx && <span class="dm-bubble__read">既読</span>}
                      <span class="dm-bubble__time">
                        {m.failed ? "未送信" : m.pending ? "送信中" : timeLabel(m.createdAt)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {blocked ? (
              <div class="dm-thread__blocked">このユーザーとはメッセージのやり取りができません。</div>
            ) : (
              <form class="dm-composer" onSubmit={send}>
                {error && <span class="error dm-composer__error">{error}</span>}
                {attachment && (
                  <div class="dm-composer__attach">
                    <img src={attachment.url} alt="添付画像" />
                    <button type="button" class="dm-composer__attach-x" onClick={() => setAttachment(null)} aria-label="画像を削除">
                      <X size={14} />
                    </button>
                  </div>
                )}
                <div class="dm-composer__field">
                  {/* ＋ボタン: 入力欄の左。ここから画像を添付する（X風）。 */}
                  <button
                    type="button"
                    class="dm-composer__plus"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                    aria-label="画像を追加"
                    title="画像を追加"
                  >
                    {uploading ? <Loader2 size={20} class="dm-spin" /> : <ImagePlus size={20} />}
                  </button>
                  <input ref={fileRef} type="file" accept="image/*" onChange={onPickFile} hidden />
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
                  {(text.trim() || attachment) && !uploading && (
                    <button class="dm-composer__send" type="submit" aria-label="送信">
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
