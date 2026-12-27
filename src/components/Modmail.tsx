import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { ArrowUp } from "lucide-preact";
import { api } from "../lib/client";

interface Thread { id: string; subject: string; lastMessageAt: string; username: string; }
interface Msg { id: string; senderId: string; isModReply: boolean; body: string; createdAt: string; username: string; }

export default function Modmail({ slug }: { slug: string }) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [isMod, setIsMod] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [subjectCur, setSubjectCur] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false); // 返信の二重送信ガード
  const [replyErr, setReplyErr] = useState("");
  const [composing, setComposing] = useState(false);
  const [creating, setCreating] = useState(false); // スレッド作成の二重送信ガード
  const [newSubject, setNewSubject] = useState("");
  const [newBody, setNewBody] = useState("");
  const [err, setErr] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  // 入力の内容に応じて縦幅を自動調整（複数行で伸び、上限で内部スクロール）
  const autosize = useCallback(() => {
    const el = replyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, []);
  useEffect(() => { autosize(); }, [reply, active, autosize]);

  // Enter=送信 / Shift+Enter=改行。IME変換中のEnterは送信しない。
  function onReplyKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void sendReply(e);
    }
  }

  async function loadThreads() {
    const { ok, data } = await api<{ threads: Thread[]; isMod: boolean }>(`/api/modmail/${slug}`);
    if (ok && data) { setThreads(data.threads); setIsMod(data.isMod); }
  }
  useEffect(() => { loadThreads(); }, []);

  async function openThread(id: string, subject: string) {
    setActive(id); setSubjectCur(subject); setComposing(false);
    const { ok, data } = await api<{ messages: Msg[] }>(`/api/modmail/thread/${id}`);
    if (ok && data) { setMsgs(data.messages); setTimeout(() => endRef.current?.scrollIntoView(), 50); }
  }

  async function sendReply(e: Event) {
    e.preventDefault();
    const body = reply.trim();
    // 二重送信ガード: 送信中・空文字・スレッド未選択なら何もしない
    if (!body || !active || sending) return;
    setSending(true);
    setReplyErr("");
    try {
      const { ok, data } = await api(`/api/modmail/thread/${active}`, { method: "POST", body: JSON.stringify({ body }) });
      if (ok) { setReply(""); openThread(active, subjectCur); }
      else setReplyErr((data as any)?.error ?? "送信に失敗しました");
    } finally {
      setSending(false);
    }
  }

  async function createThread(e: Event) {
    e.preventDefault();
    const subject = newSubject.trim();
    const body = newBody.trim();
    // 二重送信ガード: 送信中・未入力なら何もしない
    if (!subject || !body || creating) return;
    setCreating(true);
    setErr("");
    try {
      const { ok, data } = await api<{ threadId: string }>(`/api/modmail/${slug}`, {
        method: "POST",
        body: JSON.stringify({ subject, body }),
      });
      if (ok && data?.threadId) {
        setNewSubject(""); setNewBody(""); setComposing(false);
        await loadThreads();
        openThread(data.threadId, subject);
      } else setErr((data as any)?.error ?? "送信に失敗しました");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div class="modmail">
      <div class="modmail__list">
        {!isMod && (
          <button type="button" class="btn btn--primary btn--sm" style="width:100%;margin-bottom:8px" onClick={() => { setComposing(true); setActive(null); }}>
            モデレーターに連絡
          </button>
        )}
        {threads.length === 0 && <p class="muted" style="padding:8px">スレッドはありません</p>}
        {threads.map((t) => (
          <button type="button" key={t.id} class={`modmail__thread ${active === t.id ? "is-active" : ""}`} onClick={() => openThread(t.id, t.subject)}>
            <span class="modmail__subject">{t.subject}</span>
            <span class="modmail__from">@{t.username}</span>
          </button>
        ))}
      </div>

      <div class="modmail__main">
        {composing ? (
          <form class="stack" onSubmit={createThread}>
            <label>件名</label>
            <input value={newSubject} maxLength={150} required onInput={(e) => setNewSubject((e.target as HTMLInputElement).value)} />
            <label>内容</label>
            <textarea value={newBody} maxLength={4000} required onInput={(e) => setNewBody((e.target as HTMLTextAreaElement).value)} />
            {err && <span class="error">{err}</span>}
            <div><button type="submit" class="btn btn--primary btn--sm" disabled={creating || !newSubject.trim() || !newBody.trim()}>{creating ? "送信中…" : "送信"}</button></div>
          </form>
        ) : active ? (
          <>
            <h3 class="modmail__title">{subjectCur}</h3>
            <div class="modmail__msgs">
              {msgs.map((m) => (
                <div class={`dm-bubble ${m.isModReply ? "is-me" : "is-them"}`} key={m.id}>
                  <div class="dm-bubble__content">
                    {!m.isModReply && <span class="modmail__sender">@{m.username}</span>}
                    <div class="dm-bubble__body">{m.body}</div>
                  </div>
                  <div class="dm-bubble__meta">
                    <span class="dm-bubble__time">{new Date(m.createdAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>
            <form class="dm-composer" onSubmit={sendReply}>
              {replyErr && <span class="error dm-composer__error">{replyErr}</span>}
              <div class="dm-composer__field">
                <textarea
                  ref={replyRef}
                  class="dm-composer__input"
                  value={reply}
                  rows={1}
                  onInput={(e) => setReply((e.target as HTMLTextAreaElement).value)}
                  onKeyDown={onReplyKeyDown}
                  placeholder="返信…"
                  maxLength={4000}
                />
                {reply.trim() && (
                  <button class="dm-composer__send" type="submit" disabled={sending} aria-label="送信">
                    <ArrowUp size={18} />
                  </button>
                )}
              </div>
            </form>
          </>
        ) : (
          <p class="muted" style="padding:16px">スレッドを選択してください</p>
        )}
      </div>
    </div>
  );
}
