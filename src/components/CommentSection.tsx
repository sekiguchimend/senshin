import { useState, useEffect, useCallback } from "preact/hooks";
import { ArrowBigUp, ArrowBigDown, MessageSquare, Minus, Plus } from "lucide-preact";
import { api } from "../lib/client";

interface CommentNode {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  score: number;
  userVote: number;
  isDeleted: boolean;
  createdAt: number;
  parentId: string | null;
  replies: CommentNode[];
}

interface Props {
  postId: string;
  loggedIn: boolean;
  currentUserId: string | null;
  opAuthorName?: string | null; // 投稿者 = OP バッジ判定
}

// epoch(秒/ミリ秒どちらでも) → 相対時刻（utils を import せず軽量化）
function ago(ts: number): string {
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const sec = Math.floor((Date.now() - ms) / 1000);
  if (sec < 60) return `${Math.max(sec, 0)}秒前`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}日前`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}ヶ月前`;
  return `${Math.floor(mo / 12)}年前`;
}

function countReplies(n: CommentNode): number {
  let c = n.replies?.length ?? 0;
  for (const r of n.replies ?? []) c += countReplies(r);
  return c;
}

function sortTree(nodes: CommentNode[], sort: "best" | "new"): CommentNode[] {
  const cmp =
    sort === "new"
      ? (a: CommentNode, b: CommentNode) => b.createdAt - a.createdAt
      : (a: CommentNode, b: CommentNode) => b.score - a.score;
  const rec = (list: CommentNode[]): CommentNode[] =>
    [...list].sort(cmp).map((n) => ({ ...n, replies: rec(n.replies ?? []) }));
  return rec(nodes);
}

export default function CommentSection({ postId, loggedIn, currentUserId, opAuthorName = null }: Props) {
  const [comments, setComments] = useState<CommentNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState<"best" | "new">("best");

  const load = useCallback(async () => {
    const { data } = await api(`/api/posts/${postId}/comments`);
    if (data?.comments) {
      setComments(data.comments);
      setTotal(data.total ?? 0);
    }
    setLoading(false);
  }, [postId]);

  useEffect(() => {
    load();
  }, [load]);

  const sorted = sortTree(comments, sort);

  return (
    <section class="comments">
      <div class="comments__head">
        <h2 class="comments__title">{total} コメント</h2>
        <div class="comments__sort" role="tablist" aria-label="並び替え">
          {(["best", "new"] as const).map((s) => (
            <button
              key={s}
              type="button"
              class={`comments__sortbtn ${sort === s ? "is-active" : ""}`}
              aria-pressed={sort === s}
              onClick={() => setSort(s)}
            >
              {s === "best" ? "人気順" : "新着順"}
            </button>
          ))}
        </div>
      </div>

      {loggedIn ? (
        <CommentForm postId={postId} parentId={null} onPosted={load} primary />
      ) : (
        <p class="comments__signin">
          コメントするには<a href="/login">ログイン</a>してください。
        </p>
      )}

      {loading ? (
        <p class="muted" style="margin-top:16px">読み込み中…</p>
      ) : sorted.length === 0 ? (
        <p class="muted" style="margin-top:16px">まだコメントがありません。最初のコメントを書きましょう。</p>
      ) : (
        <div class="c-thread">
          {sorted.map((c) => (
            <CommentItem
              key={c.id}
              node={c}
              postId={postId}
              loggedIn={loggedIn}
              currentUserId={currentUserId}
              opAuthorName={opAuthorName}
              onChanged={load}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function CommentItem({
  node,
  postId,
  loggedIn,
  currentUserId,
  opAuthorName,
  onChanged,
}: {
  node: CommentNode;
  postId: string;
  loggedIn: boolean;
  currentUserId: string | null;
  opAuthorName: string | null;
  onChanged: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(node.body);
  const isAuthor = !!currentUserId && currentUserId === node.authorId;
  const isOP = !!opAuthorName && node.authorName === opAuthorName;
  const replyCount = countReplies(node);

  async function remove() {
    if (!confirm("このコメントを削除しますか?")) return;
    await api(`/api/comments/${node.id}`, { method: "DELETE" });
    onChanged();
  }
  async function saveEdit() {
    const { ok } = await api(`/api/comments/${node.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body: editBody }),
    });
    if (ok) {
      setEditing(false);
      onChanged();
    }
  }

  return (
    <div class={`c-node ${collapsed ? "is-collapsed" : ""}`}>
      <div
        class="c-rail"
        role="button"
        tabIndex={0}
        aria-label={collapsed ? "スレッドを展開" : "スレッドを折りたたむ"}
        onClick={() => setCollapsed((c) => !c)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setCollapsed((c) => !c);
          }
        }}
      >
        <span class="c-toggle">{collapsed ? <Plus size={12} /> : <Minus size={12} />}</span>
        <span class="c-line" aria-hidden="true" />
      </div>

      <div class="c-main">
        <div class="c-head">
          <a href={`/u/${node.authorName}`} class="c-author">
            {node.authorName}
          </a>
          {isOP && <span class="c-op" title="投稿者">OP</span>}
          <span class="c-dot" aria-hidden="true" />
          <span class="c-time">{ago(node.createdAt)}</span>
          {collapsed && replyCount > 0 && <span class="c-collapsed-note">· {replyCount} 件の返信</span>}
        </div>

        {!collapsed && (
          <>
            {editing ? (
              <div class="c-edit">
                <textarea value={editBody} onInput={(e) => setEditBody((e.target as HTMLTextAreaElement).value)} />
                <div class="c-edit__actions">
                  <button type="button" class="btn btn--sm btn--primary" onClick={saveEdit}>保存</button>
                  <button type="button" class="link-btn" onClick={() => setEditing(false)}>キャンセル</button>
                </div>
              </div>
            ) : (
              <div class="c-body">
                {node.isDeleted ? <em class="muted">[削除されました]</em> : node.body}
              </div>
            )}

            {!node.isDeleted && (
              <div class="c-actions">
                <InlineVote targetId={node.id} score={node.score} vote={node.userVote} loggedIn={loggedIn} />
                {loggedIn && (
                  <button type="button" class="c-action" onClick={() => setReplying((v) => !v)}>
                    <MessageSquare size={15} /> 返信
                  </button>
                )}
                {isAuthor && (
                  <>
                    <button type="button" class="c-action" onClick={() => setEditing((v) => !v)}>編集</button>
                    <button type="button" class="c-action" onClick={remove}>削除</button>
                  </>
                )}
                {loggedIn && <ReportButton targetType="comment" targetId={node.id} />}
              </div>
            )}

            {replying && (
              <CommentForm
                postId={postId}
                parentId={node.id}
                onPosted={() => {
                  setReplying(false);
                  onChanged();
                }}
                onCancel={() => setReplying(false)}
              />
            )}

            {node.replies?.length > 0 && (
              <div class="c-replies">
                {node.replies.map((r) => (
                  <CommentItem
                    key={r.id}
                    node={r}
                    postId={postId}
                    loggedIn={loggedIn}
                    currentUserId={currentUserId}
                    opAuthorName={opAuthorName}
                    onChanged={onChanged}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function InlineVote({
  targetId,
  score,
  vote,
  loggedIn,
}: {
  targetId: string;
  score: number;
  vote: number;
  loggedIn: boolean;
}) {
  const [s, setS] = useState(score);
  const [v, setV] = useState(vote);
  const [busy, setBusy] = useState(false);

  async function cast(value: 1 | -1) {
    if (!loggedIn) {
      window.location.href = "/login";
      return;
    }
    if (busy) return;
    setBusy(true);
    const pv = v;
    const ps = s;
    const nx = pv === value ? 0 : value;
    setV(nx);
    setS(ps + (nx - pv));
    const { ok, data } = await api("/api/vote", {
      method: "POST",
      body: JSON.stringify({ targetType: "comment", targetId, value }),
    });
    if (ok && data) {
      setV(data.value);
      if (typeof data.score === "number") setS(data.score);
    } else {
      setV(pv);
      setS(ps);
    }
    setBusy(false);
  }

  return (
    <span class={`c-vote ${v === 1 ? "is-up" : v === -1 ? "is-down" : ""}`}>
      <button type="button" class="c-vote__btn" onClick={() => cast(1)} aria-label="上に投票" aria-pressed={v === 1}>
        <ArrowBigUp size={15} fill={v === 1 ? "currentColor" : "none"} />
      </button>
      <span class="c-vote__score">{s}</span>
      <button type="button" class="c-vote__btn" onClick={() => cast(-1)} aria-label="下に投票" aria-pressed={v === -1}>
        <ArrowBigDown size={15} fill={v === -1 ? "currentColor" : "none"} />
      </button>
    </span>
  );
}

function CommentForm({
  postId,
  parentId,
  onPosted,
  onCancel,
  primary = false,
}: {
  postId: string;
  parentId: string | null;
  onPosted: () => void;
  onCancel?: () => void;
  primary?: boolean;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    const { ok, data } = await api(`/api/posts/${postId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body, parentId: parentId ?? undefined }),
    });
    setBusy(false);
    if (ok) {
      setBody("");
      onPosted();
    } else {
      setError(data?.error ?? "投稿に失敗しました");
    }
  }

  return (
    <form class={`c-form ${primary ? "c-form--primary" : ""}`} onSubmit={submit}>
      <textarea
        value={body}
        placeholder={parentId ? "返信を書く…" : "考えを共有しましょう…"}
        onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}
      />
      {error && <span class="error">{error}</span>}
      <div class="c-form__actions">
        {onCancel && (
          <button type="button" class="btn btn--sm btn--ghost" onClick={onCancel}>キャンセル</button>
        )}
        <button class="btn btn--sm btn--primary" type="submit" disabled={busy || !body.trim()}>
          {busy ? "送信中…" : parentId ? "返信" : "コメント"}
        </button>
      </div>
    </form>
  );
}

function ReportButton({ targetType, targetId }: { targetType: "post" | "comment"; targetId: string }) {
  const [done, setDone] = useState(false);
  async function report() {
    const reason = prompt("通報理由を入力してください");
    if (!reason) return;
    await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, reason }),
    });
    setDone(true);
  }
  return (
    <button type="button" class="c-action" onClick={report} disabled={done}>
      {done ? "通報済み" : "通報"}
    </button>
  );
}
