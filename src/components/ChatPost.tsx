import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import { createPortal } from "preact/compat";
import { Clock, Users, X, ArrowUp, LogOut } from "lucide-preact";
import { api } from "../lib/client";

interface Participant { username: string; name: string | null; image: string | null; }
interface ChatMsg {
  id: string;
  body: string;
  fromMe: boolean;
  senderName: string;
  senderImage: string | null;
  createdAt: number | string;
  pending?: boolean;
}
interface RoomState {
  title: string;
  endsAt: number | string;
  ended: boolean;
  restricted: boolean;
  isMember: boolean;
  canJoin: boolean;
  canView: boolean;
  isParticipant: boolean;
  participants: Participant[];
  messages: ChatMsg[];
}
interface Props {
  postId: string;
  title: string;
  endsAt: number;            // ms
  endedInitial: boolean;
  participants: Participant[];
  loggedIn: boolean;
  viewerName?: string;
  viewerImage?: string | null;
}

function ms(v: number | string): number {
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}
function fmt(remainMs: number): string {
  const s = Math.max(0, Math.floor(remainMs / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
function Avatar({ src, name, size }: { src: string | null; name: string; size: number }) {
  const initial = (name ?? "?").trim().charAt(0) || "?";
  return (
    <span class="avatar" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.42))}px` }}>
      {src ? <img src={src} alt={name} loading="lazy" /> : <span aria-hidden="true">{initial}</span>}
    </span>
  );
}

export default function ChatPost({ postId, title, endsAt, endedInitial, participants: initialParticipants, loggedIn, viewerName = "", viewerImage = null }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [endsAtMs, setEndsAtMs] = useState(endsAt); // サーバで繰り上げ終了され得るので state で追従
  const [forceEnded, setForceEnded] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<RoomState | null>(null);
  const [participants, setParticipants] = useState<Participant[]>(initialParticipants ?? []);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string>>(new Set());
  const lastAt = useRef<number | string | null>(null);
  const openRef = useRef(false);
  openRef.current = open;

  const remain = endsAtMs - nowMs;
  const ended = endedInitial || forceEnded || remain <= 0;

  // 1秒ごとにカウントダウン更新（終了したら停止）
  useEffect(() => {
    if (ended) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ended]);

  // 開いている最中に時間切れになったら、モーダルを閉じる（終了後は履歴を見せない）
  useEffect(() => {
    if (ended && open) setOpen(false);
  }, [ended, open]);

  const scrollDown = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const apply = useCallback((data: RoomState) => {
    setState(data);
    setEndsAtMs(ms(data.endsAt));
    if (data.ended) setForceEnded(true);
    setParticipants(data.participants ?? []);
    const msgs = data.messages ?? [];
    seen.current = new Set(msgs.map((m) => m.id));
    lastAt.current = msgs.length ? msgs[msgs.length - 1].createdAt : null;
    setMessages(msgs);
    requestAnimationFrame(scrollDown);
  }, [scrollDown]);

  async function openChat() {
    if (ended) return; // 終了後は開かない（履歴も見せない）
    setOpen(true);
    setError("");
    await api(`/api/chat/${postId}/join`, { method: "POST" });
    const { ok, data } = await api<RoomState>(`/api/chat/${postId}`);
    if (ok && data) {
      // サーバ側で既に終了（投稿者が抜けた等）していたら開かない
      if (data.ended) { setEndsAtMs(ms(data.endsAt)); setForceEnded(true); setOpen(false); return; }
      apply(data);
    } else setError((data as any)?.error ?? "読み込みに失敗しました");
  }
  function closeChat() { setOpen(false); }

  async function leave() {
    await api(`/api/chat/${postId}/leave`, { method: "POST" }).catch(() => {});
    setParticipants((prev) => prev.filter((p) => p.username !== viewerName));
    setOpen(false);
  }

  // モーダルを開いている間はポーリングで新着を取得
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = async () => {
      if (stopped || document.hidden) { timer = setTimeout(run, 3000); return; }
      const q = lastAt.current ? `?after=${encodeURIComponent(lastAt.current)}` : "";
      const { ok, data } = await api<RoomState>(`/api/chat/${postId}${q}`);
      if (!stopped && ok && data && openRef.current) {
        setState(data);
        setEndsAtMs(ms(data.endsAt));
        if (data.ended) setForceEnded(true); // 時間切れ/投稿者退出をポーリングで検知→強制終了
        setParticipants(data.participants ?? []);
        const fresh = (data.messages ?? []).filter((m) => !seen.current.has(m.id));
        if (fresh.length) {
          fresh.forEach((m) => seen.current.add(m.id));
          lastAt.current = fresh[fresh.length - 1].createdAt;
          setMessages((prev) => [...prev, ...fresh]);
          requestAnimationFrame(scrollDown);
        }
      }
      if (!stopped) timer = setTimeout(run, 3000);
    };
    timer = setTimeout(run, 3000);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [open, postId, scrollDown]);

  async function send(e: Event) {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy || ended) return;
    setBusy(true);
    setError("");
    const tempId = `tmp-${Date.now()}`;
    const optimistic: ChatMsg = { id: tempId, body, fromMe: true, senderName: "", senderImage: null, createdAt: new Date().toISOString(), pending: true };
    setMessages((prev) => [...prev, optimistic]);
    setText("");
    requestAnimationFrame(scrollDown);
    const { ok, data } = await api<{ message: ChatMsg; error?: string }>(`/api/chat/${postId}/message`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    setBusy(false);
    if (ok && data?.message) {
      seen.current.add(data.message.id);
      lastAt.current = data.message.createdAt;
      setMessages((prev) => prev.map((m) => (m.id === tempId ? data.message : m)));
    } else {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setText((t) => t || body);
      setError(data?.error ?? "送信に失敗しました");
      if (data?.error && /終了/.test(data.error)) setForceEnded(true); // 送信時に終了が判明→強制終了
    }
  }

  const shownParticipants = participants.slice(0, 6);
  const extra = participants.length - shownParticipants.length;

  return (
    <div class={`chatpost ${ended ? "is-ended" : "is-live"}`}>
      <div class="chatpost__row">
        <span class={`chatpost__badge ${ended ? "" : "is-live"}`}>
          {ended ? "終了" : <><Clock size={13} /> {fmt(remain)}</>}
        </span>
        <span class="chatpost__label">{ended ? "チャットは終了しました" : "使い捨てチャット（15分限定）"}</span>
      </div>

      {participants.length > 0 && (
        <div class="chatpost__people">
          <span class="chatpost__avatars">
            {shownParticipants.map((p) => <Avatar key={p.username} src={p.image} name={p.name ?? p.username} size={26} />)}
          </span>
          <span class="chatpost__count"><Users size={13} /> {participants.length}人{ended ? "が参加" : ""}{extra > 0 ? "" : ""}</span>
        </div>
      )}
      {ended && participants.length === 0 && <div class="chatpost__count muted">参加者はいませんでした</div>}

      {!ended && (
        loggedIn ? (
          <button type="button" class="btn btn--sm chatpost__join" onClick={openChat}>チャットに参加</button>
        ) : (
          <a href="/login" class="btn btn--sm chatpost__join">ログインして参加</a>
        )
      )}

      {open && createPortal(
        <div class="chatmodal-overlay" onClick={closeChat}>
          <div class="chatmodal" onClick={(e) => e.stopPropagation()}>
            <header class="chatmodal__head">
              <div class="chatmodal__title">
                <span class="chatmodal__name">{title}</span>
                <span class={`chatmodal__timer ${ended ? "is-ended" : ""}`}>
                  {ended ? "終了しました" : <><Clock size={13} /> あと {fmt(remain)}</>}
                </span>
              </div>
              <div class="chatmodal__headbtns">
                {!ended && <button type="button" class="dm-icon-btn chatmodal__leave" onClick={leave} aria-label="退出" title="退出"><LogOut size={17} /></button>}
                <button type="button" class="dm-icon-btn" onClick={closeChat} aria-label="閉じる"><X size={18} /></button>
              </div>
            </header>

            <div class="chatmodal__people">
              {participants.map((p) => (
                <a class="chatmodal__person" key={p.username} href={`/u/${p.username}`} title={`@${p.username}`}>
                  <Avatar src={p.image} name={p.name ?? p.username} size={30} />
                </a>
              ))}
            </div>

            <div class="chatmodal__list" ref={listRef}>
              {error && <p class="error" style="padding:8px 12px">{error}</p>}
              {state && !state.canView ? (
                <p class="chatmodal__empty">このチャットのメッセージは参加者のみ閲覧できます。</p>
              ) : messages.length === 0 ? (
                <p class="chatmodal__empty">{ended ? "メッセージはありませんでした。" : "まだ発言がありません。最初の一言を！"}</p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} class={`chatmsg ${m.fromMe ? "is-me" : "is-them"} ${m.pending ? "is-pending" : ""}`}>
                    {/* 相手の発言のみ、横に本人アイコン。タップでプロフィールへ。 */}
                    {!m.fromMe && (
                      <a href={`/u/${m.senderName}`} class="chatmsg__ava" title={`@${m.senderName}`}>
                        <Avatar src={m.senderImage} name={m.senderName} size={28} />
                      </a>
                    )}
                    <div class="chatmsg__main">
                      <span class="chatmsg__bubble">{m.body}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {ended ? (
              <div class="chatmodal__ended">このチャットは終了しました</div>
            ) : (
              <form class="chatmodal__composer" onSubmit={send}>
                <input
                  class="chatmodal__input"
                  value={text}
                  onInput={(e) => setText((e.target as HTMLInputElement).value)}
                  placeholder="メッセージを入力…"
                  maxLength={2000}
                />
                <button class="chatmodal__send" type="submit" disabled={!text.trim() || busy} aria-label="送信">
                  <ArrowUp size={18} />
                </button>
              </form>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
