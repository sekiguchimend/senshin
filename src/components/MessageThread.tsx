import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../lib/client";

interface Msg {
  id: string;
  body: string;
  fromMe: boolean;
  createdAt: number | string;
  isRead?: boolean;
}
interface Props {
  username: string;
  initialMessages: Msg[];
  initialBlocked: boolean;
}

function timeLabel(v: number | string): string {
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(v);
  return d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

export default function MessageThread({ username, initialMessages, initialBlocked }: Props) {
  const [messages, setMessages] = useState<Msg[]>(initialMessages);
  const [blocked, setBlocked] = useState(initialBlocked);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set(initialMessages.map((m) => m.id)));

  function scrollToBottom() {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  useEffect(() => {
    scrollToBottom();
  }, []);

  // ポーリング: 4秒ごとに新着を取得
  useEffect(() => {
    if (blocked) return;
    let alive = true;
    const tick = async () => {
      const { ok, data } = await api(`/api/messages/${username}`);
      if (!alive || !ok) return;
      if (data?.blocked) {
        setBlocked(true);
        return;
      }
      const incoming: Msg[] = data?.messages ?? [];
      const fresh = incoming.filter((m) => !seen.current.has(m.id));
      if (fresh.length) {
        fresh.forEach((m) => seen.current.add(m.id));
        setMessages((prev) => [...prev, ...fresh]);
        requestAnimationFrame(scrollToBottom);
      }
    };
    const id = setInterval(tick, 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [username, blocked]);

  async function send(e: Event) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    const { ok, data } = await api(`/api/messages/${username}`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    if (ok && data?.message) {
      seen.current.add(data.message.id);
      setMessages((prev) => [...prev, data.message]);
      setText("");
      requestAnimationFrame(scrollToBottom);
    } else {
      setError(data?.error ?? "送信に失敗しました");
      if (data?.error) setBlocked((b) => b || /送れません/.test(data.error));
    }
    setSending(false);
  }

  return (
    <div class="dm-thread">
      <div class="dm-thread__list" ref={listRef}>
        {messages.length === 0 ? (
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
          <div class="dm-composer__row">
            <input
              class="dm-composer__input"
              value={text}
              onInput={(e) => setText((e.target as HTMLInputElement).value)}
              placeholder="メッセージを入力…"
              maxLength={4000}
            />
            <button class="btn btn--primary btn--sm" type="submit" disabled={sending || !text.trim()}>
              送信
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
