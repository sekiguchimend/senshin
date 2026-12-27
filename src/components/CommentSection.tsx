import { useState, useEffect, useCallback } from "preact/hooks";
import { ArrowBigUp, ArrowBigDown, MessageSquare, Minus, Plus, MoreHorizontal, Pencil, Trash2, Flag } from "lucide-preact";
import { api } from "../lib/client";
import ConfirmModal from "./ui/ConfirmModal";

const REPORT_REASONS = ["スパム", "ハラスメント・いやがらせ", "不適切なコンテンツ", "その他"];

interface CommentNode {
  id: string;
  authorId: string;
  authorName: string;
  authorImage: string | null;
  body: string;
  score: number;
  up: number;
  down: number;
  userVote: number;
  isDeleted: boolean;
  createdAt: number | string;
  parentId: string | null;
  replies: CommentNode[];
}

// createdAt は API では Date の ISO 文字列になる場合があるため、ms に正規化する
function toMs(ts: number | string): number {
  if (typeof ts === "number") return ts < 1e12 ? ts * 1000 : ts;
  const n = Date.parse(ts);
  return Number.isNaN(n) ? 0 : n;
}

interface Props {
  postId: string;
  loggedIn: boolean;
  currentUserId: string | null;
  opAuthorName?: string | null; // 投稿者 = OP バッジ判定
  initialComments?: CommentNode[]; // SSR で用意したコメントツリー（初回fetchを省いて即描画）
  initialTotal?: number;           // コメント総数（初期表示が一部のとき用）
  initialHasMore?: boolean;        // SSR が一部のみ返したか（「もっと見る」表示）
}

// epoch(秒/ミリ秒どちらでも) → 相対時刻（utils を import せず軽量化）
function ago(ts: number | string): string {
  const ms = toMs(ts);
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

type CommentSort = "best" | "new" | "top" | "controversial";

// 人気順(best): Wilson スコア下限。賛成比率を票数で信頼区間補正（少数票の高評価を過大評価しない）。
// Reddit の "best" と同じ考え方。z=1.281551565545 は信頼度80%。
function wilson(up: number, down: number): number {
  const n = up + down;
  if (n === 0) return 0;
  const z = 1.281551565545;
  const p = up / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
}

// 物議(controversial): 賛否が両方多く、かつ均衡しているほど高い。Reddit の controversy と同式。
// magnitude^balance（balance は少数側/多数側の比）。片側しか無ければ 0。
function controversy(up: number, down: number): number {
  if (up <= 0 || down <= 0) return 0;
  const magnitude = up + down;
  const balance = up > down ? down / up : up / down;
  return Math.pow(magnitude, balance);
}

function sortTree(nodes: CommentNode[], sort: CommentSort): CommentNode[] {
  const cmp =
    sort === "new"
      ? (a: CommentNode, b: CommentNode) => toMs(b.createdAt) - toMs(a.createdAt)
      : sort === "controversial"
        ? (a: CommentNode, b: CommentNode) =>
            controversy(b.up, b.down) - controversy(a.up, a.down) || toMs(b.createdAt) - toMs(a.createdAt)
        : sort === "top"
          ? // トップ: 総得票（up - down）が高い順
            (a: CommentNode, b: CommentNode) => (b.up - b.down) - (a.up - a.down) || toMs(b.createdAt) - toMs(a.createdAt)
          : // 人気順(best): Wilson スコア順
            (a: CommentNode, b: CommentNode) => wilson(b.up, b.down) - wilson(a.up, a.down) || toMs(b.createdAt) - toMs(a.createdAt);
  const rec = (list: CommentNode[]): CommentNode[] =>
    [...list].sort(cmp).map((n) => ({ ...n, replies: rec(n.replies ?? []) }));
  return rec(nodes);
}

export default function CommentSection({ postId, loggedIn, currentUserId, opAuthorName = null, initialComments, initialTotal = 0, initialHasMore = false }: Props) {
  const [comments, setComments] = useState<CommentNode[]>(initialComments ?? []);
  // SSR 済みなら最初からコメントがあるのでスピナーを出さない（後追いfetch待ちをなくす）。
  const [loading, setLoading] = useState(!initialComments);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState(initialTotal);
  const [sort, setSort] = useState<CommentSort>("best");

  // 全コメントを取得（「もっと見る」/投稿・投票・削除後の最新化）。API は全件を返す。
  const load = useCallback(async () => {
    const { data } = await api(`/api/posts/${postId}/comments`);
    if (data?.comments) {
      setComments(data.comments);
      setHasMore(false); // 全件取得したので以降は非表示
      if (typeof data.total === "number") setTotal(data.total);
    }
    setLoading(false);
  }, [postId]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    await load();
    setLoadingMore(false);
  }, [load]);

  useEffect(() => {
    // SSR で初期コメントを受け取っている場合は初回fetchをスキップ（即表示）。
    // 投稿/投票/削除後は load() が呼ばれて最新化される。
    if (!initialComments) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const sorted = sortTree(comments, sort);

  return (
    <section class="comments" id="comments">
      <div class="comments__head">
        <div class="comments__sort" role="tablist" aria-label="並び替え">
          {(["best", "top", "new", "controversial"] as const).map((s) => (
            <button
              key={s}
              type="button"
              class={`comments__sortbtn ${sort === s ? "is-active" : ""}`}
              aria-pressed={sort === s}
              onClick={() => setSort(s)}
            >
              {s === "best" ? "人気順" : s === "top" ? "トップ" : s === "new" ? "新着順" : "物議"}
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

      {hasMore && (
        <button type="button" class="comments__more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "読み込み中…" : `残りのコメントを表示${total ? `（全${total}件）` : ""}`}
        </button>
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
  const [confirmDel, setConfirmDel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const isAuthor = !!currentUserId && currentUserId === node.authorId;
  const isOP = !!opAuthorName && node.authorName === opAuthorName;
  const replyCount = countReplies(node);

  async function remove() {
    setDeleting(true);
    await api(`/api/comments/${node.id}`, { method: "DELETE" });
    setDeleting(false);
    setConfirmDel(false);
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
  async function submitReport() {
    if (!reason) return;
    setReporting(true);
    await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({ targetType: "comment", targetId: node.id, reason }),
    });
    setReporting(false);
    setReportOpen(false);
    setReported(true);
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
          <a href={`/u/${node.authorName}`} class="c-avatar avatar" aria-label={node.authorName}>
            {node.authorImage
              ? <img src={node.authorImage} alt="" loading="lazy" />
              : <span aria-hidden="true">{(node.authorName || "?").charAt(0)}</span>}
          </a>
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
                {(isAuthor || (loggedIn && !isAuthor)) && (
                  <div class="ovmenu c-menu">
                    <button
                      type="button"
                      class="c-action c-action--icon"
                      aria-label="コメントメニュー"
                      onClick={() => setMenuOpen((o) => !o)}
                      onBlur={() => setTimeout(() => setMenuOpen(false), 150)}
                    >
                      <MoreHorizontal size={16} />
                    </button>
                    {menuOpen && (
                      <div class="ovmenu__pop" role="menu">
                        {isAuthor && (
                          <>
                            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setMenuOpen(false); setEditing(true); }}><Pencil size={16} />編集</button>
                            <button type="button" class="ovmenu__danger" onMouseDown={(e) => e.preventDefault()} onClick={() => { setMenuOpen(false); setConfirmDel(true); }}><Trash2 size={16} />削除</button>
                          </>
                        )}
                        {loggedIn && !isAuthor && (
                          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setMenuOpen(false); setReportOpen(true); }} disabled={reported}>
                            <Flag size={16} />{reported ? "通報済み" : "通報"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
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

      <ConfirmModal
        open={confirmDel}
        title="コメントを削除"
        message="このコメントを削除しますか？この操作は取り消せません。"
        confirmLabel="削除する"
        danger
        busy={deleting}
        onConfirm={remove}
        onCancel={() => setConfirmDel(false)}
      />

      <ConfirmModal
        open={reportOpen}
        title="コメントを通報"
        confirmLabel="通報する"
        danger
        busy={reporting}
        confirmDisabled={!reason}
        onConfirm={submitReport}
        onCancel={() => setReportOpen(false)}
      >
        <p class="cmodal__msg">通報の理由を選択してください。</p>
        <div class="cmodal__reasons">
          {REPORT_REASONS.map((r) => (
            <label key={r} class={`cmodal__reason ${reason === r ? "is-active" : ""}`}>
              <input type="radio" name={`report-${node.id}`} value={r} checked={reason === r} onChange={() => setReason(r)} />
              <span>{r}</span>
            </label>
          ))}
        </div>
      </ConfirmModal>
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
  // 返信フォームは最初から展開。トップのフォームはフォーカスで展開（1行→2行）。
  const [expanded, setExpanded] = useState(!!parentId);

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
      if (!parentId) setExpanded(false);
      onPosted();
    } else {
      setError(data?.error ?? "投稿に失敗しました");
    }
  }

  function cancel() {
    setBody("");
    setError("");
    setExpanded(false);
    onCancel?.();
  }

  return (
    <form class={`c-form ${primary ? "c-form--primary" : ""} ${expanded ? "is-expanded" : ""}`} onSubmit={submit}>
      <textarea
        class="c-form__input"
        value={body}
        placeholder={parentId ? "返信を書く…" : "考えを共有しましょう…"}
        onFocus={() => setExpanded(true)}
        onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}
      />
      {error && <span class="error c-form__error">{error}</span>}
      {(expanded || body.trim()) && (
        <div class="c-form__actions">
          <button type="button" class="btn btn--sm btn--ghost" onClick={cancel}>キャンセル</button>
          <button class="btn btn--sm btn--primary" type="submit" disabled={busy || !body.trim()}>
            {busy ? "送信中…" : parentId ? "返信" : "コメント"}
          </button>
        </div>
      )}
    </form>
  );
}

