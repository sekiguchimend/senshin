import { useState, useEffect } from "preact/hooks";
import { ChevronDown, ChevronsUpDown, ImagePlus } from "lucide-preact";
import { api } from "../lib/client";
import { checkImageFile } from "../lib/upload";

interface CommunityOption {
  slug: string;
  title: string;
  iconImage?: string | null;
}
interface Flair {
  id: string;
  name: string;
  color: string | null;
}

interface Props {
  communities: CommunityOption[];
  defaultSlug?: string;
}

export default function PostForm({ communities, defaultSlug }: Props) {
  const [type, setType] = useState<"text" | "link" | "image" | "poll" | "chat">("text");
  const [communitySlug, setCommunitySlug] = useState(defaultSlug ?? communities[0]?.slug ?? "");
  const [groupOpen, setGroupOpen] = useState(false);
  const selectedCommunity = communities.find((c) => c.slug === communitySlug);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [imageKey, setImageKey] = useState("");
  const [imageKeys, setImageKeys] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [isSpoiler, setIsSpoiler] = useState(false);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [pollDays, setPollDays] = useState("");
  const [publishAt, setPublishAt] = useState("");
  const [flairs, setFlairs] = useState<Flair[]>([]);
  const [flairId, setFlairId] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  // 使い捨てチャット: 入室を許可するユーザー（未選択=グループ全員）
  type MiniUser = { username: string; name: string | null; image: string | null };
  const [chatAllowed, setChatAllowed] = useState<MiniUser[]>([]);
  const [chatQuery, setChatQuery] = useState("");
  const [chatResults, setChatResults] = useState<MiniUser[]>([]);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [crosspostOfId, setCrosspostOfId] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState("");

  // URL から crosspost / draft を読み込む
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const cx = p.get("crosspost");
    if (cx) { setCrosspostOfId(cx); setType("text"); }
    const dft = p.get("draft");
    if (dft) {
      api<{ drafts: any[] }>("/api/drafts").then(({ ok, data }) => {
        if (!ok) return;
        const d = (data?.drafts ?? []).find((x) => x.id === dft);
        if (d) {
          setDraftId(d.id); setType(d.type ?? "text"); setTitle(d.title ?? "");
          setBody(d.body ?? ""); setUrl(d.url ?? ""); setImageKey(d.imageKey ?? "");
          if (d.communitySlug) setCommunitySlug(d.communitySlug);
        }
      });
    }
  }, []);

  // グループが変わったらフレア候補を読み込む
  useEffect(() => {
    let alive = true;
    setFlairId("");
    if (!communitySlug) { setFlairs([]); return; }
    api<{ flairs: Flair[] }>(`/api/communities/${communitySlug}/flairs`).then(({ ok, data }) => {
      if (alive && ok) setFlairs(data?.flairs ?? []);
    });
    return () => { alive = false; };
  }, [communitySlug]);

  // チャットの参加者候補を検索（type=chat のときのみ）
  useEffect(() => {
    if (type !== "chat" || !communitySlug) { setChatResults([]); return; }
    let alive = true;
    const id = setTimeout(() => {
      api<{ members: MiniUser[] }>(`/api/communities/${communitySlug}/member-search?q=${encodeURIComponent(chatQuery.trim())}`)
        .then(({ ok, data }) => {
          if (!alive) return;
          const picked = new Set(chatAllowed.map((m) => m.username));
          setChatResults((data?.members ?? []).filter((m) => !picked.has(m.username)));
        });
    }, 180);
    return () => { alive = false; clearTimeout(id); };
  }, [type, communitySlug, chatQuery, chatAllowed]);

  function handleFile(e: Event) {
    const input = e.target as HTMLInputElement;
    uploadFiles(Array.from(input.files ?? []));
    input.value = ""; // 同じファイルを選び直せるようにリセット
  }
  async function uploadFiles(files: File[]) {
    if (!files.length || uploading) return;
    setUploading(true);
    setError("");
    const keys: string[] = [];
    for (const file of files.slice(0, 8)) {
      const bad = checkImageFile(file);
      if (bad) { setError(bad); break; }
      const form = new FormData();
      form.append("file", file);
      const { ok, data } = await api("/api/upload", { method: "POST", body: form });
      if (ok && data?.key) keys.push(data.key);
      else { setError(data?.error ?? "アップロードに失敗しました"); break; }
    }
    setUploading(false);
    if (keys.length) {
      setImageKeys((prev) => [...prev, ...keys].slice(0, 8));
      setImageKey((prev) => prev || keys[0]);
    }
  }

  function removeImage(key: string) {
    setImageKeys((prev) => prev.filter((k) => k !== key));
    setImageKey((prev) => (prev === key ? "" : prev));
  }

  function setPollOpt(i: number, v: string) { setPollOptions((o) => o.map((x, idx) => (idx === i ? v : x))); }
  function addPollOpt() { setPollOptions((o) => (o.length < 6 ? [...o, ""] : o)); }
  function removePollOpt(i: number) { setPollOptions((o) => (o.length > 2 ? o.filter((_, idx) => idx !== i) : o)); }

  async function persistDraft(silent: boolean) {
    const payload: any = { id: draftId ?? undefined, communitySlug, type, title, body, url, imageKey: imageKey || (imageKeys[0] ?? "") };
    const { ok, data } = await api<{ id: string }>("/api/drafts", { method: "POST", body: JSON.stringify(payload) });
    if (ok && data?.id) {
      setDraftId(data.id);
      setSavedMsg(silent ? "自動保存しました" : "下書きを保存しました");
      setTimeout(() => setSavedMsg(""), silent ? 1200 : 1500);
    }
  }
  function saveDraft() { persistDraft(false); }

  // 自動保存: タイトルか本文があるとき、入力停止から1.5秒後に下書きを保存。
  useEffect(() => {
    if (!title.trim() && !body.trim()) return;
    const t = setTimeout(() => { persistDraft(true); }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, body, url, type, communitySlug]);

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const payload: any = { communitySlug, type, title, isSpoiler };
    if (flairId) payload.flairId = flairId;
    if (crosspostOfId) payload.crosspostOfId = crosspostOfId;
    if (type === "text") payload.body = body;
    if (type === "link") payload.url = url;
    if (type === "image") {
      if (imageKeys.length > 1) payload.imageKeys = imageKeys;
      else payload.imageKey = imageKey || imageKeys[0];
    }
    if (type === "poll") {
      payload.body = body;
      payload.pollOptions = pollOptions.map((o) => o.trim()).filter(Boolean);
      payload.pollMultiple = pollMultiple;
      if (pollDays) payload.pollDays = Number(pollDays);
    }
    if (type === "chat" && chatAllowed.length) {
      payload.chatAllowedUsernames = chatAllowed.map((m) => m.username);
    }
    if (publishAt) {
      const t = Math.floor(new Date(publishAt).getTime() / 1000);
      if (t > Math.floor(Date.now() / 1000)) payload.publishAt = t;
    }

    const { ok, data } = await api("/api/posts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (ok && data?.post) {
      // 公開できたら下書きを削除
      if (draftId) await api(`/api/drafts/${draftId}`, { method: "DELETE" });
      window.location.href = `/g/${data.post.communitySlug}/${data.post.id}`;
    } else {
      setBusy(false);
      setError(data?.error ?? "投稿に失敗しました");
    }
  }

  return (
    <form class="stack" onSubmit={submit}>
      {crosspostOfId && <p class="muted">🔁 クロスポストを作成します（元の投稿を引用）。</p>}

      <label>グループ</label>
      <div class="gselect">
        <button
          type="button"
          class="gselect__btn"
          aria-haspopup="listbox"
          aria-expanded={groupOpen}
          onClick={() => setGroupOpen((o) => !o)}
          onBlur={() => setTimeout(() => setGroupOpen(false), 150)}
        >
          <span class="gselect__ava avatar">
            {selectedCommunity?.iconImage
              ? <img src={selectedCommunity.iconImage} alt="" />
              : <span aria-hidden="true">{(selectedCommunity?.slug ?? "?").charAt(0)}</span>}
          </span>
          <span class="gselect__name">g/{selectedCommunity?.slug ?? "選択"}</span>
          <ChevronsUpDown size={16} class="gselect__caret" />
        </button>
        {groupOpen && (
          <div class="gselect__pop" role="listbox">
            {communities.map((c) => (
              <button
                type="button"
                role="option"
                key={c.slug}
                aria-selected={c.slug === communitySlug}
                class={`gselect__opt ${c.slug === communitySlug ? "is-active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setCommunitySlug(c.slug); setGroupOpen(false); }}
              >
                <span class="gselect__ava avatar">
                  {c.iconImage ? <img src={c.iconImage} alt="" /> : <span aria-hidden="true">{c.slug.charAt(0)}</span>}
                </span>
                <span class="gselect__optmain">
                  <span class="gselect__name">g/{c.slug}</span>
                  <span class="gselect__title">{c.title}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <label>種類</label>
      <div class="board-sort">
        {(["text", "link", "image", "poll", "chat"] as const).map((t) => (
          <a
            href="#"
            class={type === t ? "is-active" : ""}
            onClick={(e) => {
              e.preventDefault();
              setType(t);
            }}
          >
            {t === "text" ? "テキスト" : t === "link" ? "リンク" : t === "image" ? "画像" : t === "poll" ? "投票" : "チャット"}
          </a>
        ))}
      </div>

      <label for="pf-title">タイトル</label>
      <input id="pf-title" value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} required maxLength={300} />

      {type === "text" && (
        <>
          <label for="pf-body">本文 (Markdown可)</label>
          <textarea id="pf-body" value={body} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} />
        </>
      )}
      {type === "link" && (
        <>
          <label for="pf-url">URL</label>
          <input id="pf-url" type="url" value={url} onInput={(e) => setUrl((e.target as HTMLInputElement).value)} required />
        </>
      )}
      {type === "image" && (
        <>
          <label>画像（複数選択可・最大8枚）</label>
          <label
            class={`dropzone ${dragOver ? "is-over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              uploadFiles(Array.from((e as DragEvent).dataTransfer?.files ?? []));
            }}
          >
            <input type="file" accept="image/*" multiple onChange={handleFile} hidden />
            <ImagePlus size={28} class="dropzone__icon" />
            <span class="dropzone__sub">クリックして選択（最大8枚）</span>
          </label>
          {uploading && <span class="muted">アップロード中...</span>}
          {imageKeys.length > 0 && (
            <div class="postform__imgs">
              {imageKeys.map((k) => (
                <span class="postform__img" key={k}>
                  <img src={`/api/media/${k}`} alt="" />
                  <button type="button" onClick={() => removeImage(k)} aria-label="削除">×</button>
                </span>
              ))}
            </div>
          )}
        </>
      )}

      {type === "poll" && (
        <>
          <label>本文（任意）</label>
          <textarea value={body} onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} />
          <label>選択肢（2〜6）</label>
          {pollOptions.map((o, i) => (
            <div class="postform__pollopt" key={i}>
              <input value={o} maxLength={100} placeholder={`選択肢 ${i + 1}`} onInput={(e) => setPollOpt(i, (e.target as HTMLInputElement).value)} />
              {pollOptions.length > 2 && <button type="button" onClick={() => removePollOpt(i)} aria-label="削除">×</button>}
            </div>
          ))}
          {pollOptions.length < 6 && <button type="button" class="btn btn--outline btn--sm" onClick={addPollOpt}>+ 選択肢を追加</button>}
          <label class="postform__check" style="margin-top:6px">
            <input type="checkbox" checked={pollMultiple} onChange={(e) => setPollMultiple((e.target as HTMLInputElement).checked)} />
            複数選択を許可する
          </label>
          <label>投票期限</label>
          <div class="select-wrap">
            <select class="select-native" value={pollDays} onChange={(e) => setPollDays((e.target as HTMLSelectElement).value)}>
              <option value="">無期限</option>
              <option value="1">1日</option>
              <option value="3">3日</option>
              <option value="7">7日</option>
              <option value="14">14日</option>
              <option value="30">30日</option>
            </select>
            <ChevronDown size={18} class="select-caret" />
          </div>
        </>
      )}

      {type === "chat" && (
        <>
          <p class="muted" style="font-size:0.85rem">
            タイトルのチャットを作成します。<b>15分間だけ</b>開けるグループ専用チャットです。参加者はアイコンで表示されます。終了後は投稿が残り「終了しました」と参加者が表示されます。
          </p>
          <label>参加できる人</label>
          <p class="muted" style="font-size:0.8rem;margin-top:0">未選択ならグループの全メンバーが参加できます。選ぶと、その人（と自分）だけが参加できます。</p>
          {chatAllowed.length > 0 && (
            <div class="postform__chips">
              {chatAllowed.map((m) => (
                <span class="postform__chip" key={m.username}>
                  @{m.username}
                  <button type="button" aria-label="外す" onClick={() => setChatAllowed((prev) => prev.filter((x) => x.username !== m.username))}>×</button>
                </span>
              ))}
            </div>
          )}
          <input
            value={chatQuery}
            placeholder="ユーザー名で検索して追加…"
            onInput={(e) => setChatQuery((e.target as HTMLInputElement).value)}
          />
          {chatResults.length > 0 && (
            <div class="postform__memberlist">
              {chatResults.map((m) => (
                <button
                  type="button"
                  class="postform__memberopt"
                  key={m.username}
                  onClick={() => { setChatAllowed((prev) => [...prev, m]); setChatQuery(""); }}
                >
                  <span class="postform__mavatar">{m.image ? <img src={m.image} alt="" /> : (m.name ?? m.username).charAt(0)}</span>
                  <span>@{m.username}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {flairs.length > 0 && (
        <>
          <label>フレア（任意）</label>
          <div class="select-wrap">
            <select class="select-native" value={flairId} onChange={(e) => setFlairId((e.target as HTMLSelectElement).value)}>
              <option value="">なし</option>
              {flairs.map((f) => <option value={f.id}>{f.name}</option>)}
            </select>
            <ChevronDown size={18} class="select-caret" />
          </div>
        </>
      )}

      <div class="postform__flags">
        <label class="postform__check">
          <input type="checkbox" checked={isSpoiler} onChange={(e) => setIsSpoiler((e.target as HTMLInputElement).checked)} />
          ネタバレを含む
        </label>
      </div>

      <label>公開予約（任意）</label>
      <input
        type="datetime-local"
        class="postform__datetime"
        value={publishAt}
        onInput={(e) => setPublishAt((e.target as HTMLInputElement).value)}
      />
      {publishAt && <span class="muted" style="font-size:0.8rem">指定時刻まで自分だけに表示され、以降フィードに公開されます。</span>}

      {error && <span class="error">{error}</span>}
      {savedMsg && <span class="muted">{savedMsg}</span>}
      <div class="postform__actions">
        <button class="btn btn--primary btn--sm" type="submit" disabled={busy || uploading || (type === "image" && imageKeys.length === 0)}>
          {busy ? "投稿中..." : "投稿する"}
        </button>
        <button class="btn btn--outline btn--sm" type="button" onClick={saveDraft} disabled={busy}>下書き保存</button>
      </div>
    </form>
  );
}
