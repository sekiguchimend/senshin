import { useEffect, useState } from "preact/hooks";
import { api } from "../lib/client";
import MemberSuggestInput from "./ui/MemberSuggestInput";
import Modmail from "./Modmail";

interface Props {
  slug: string;
  communityId: string;
}
interface ReportItem {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  communityId: string;
  reporterName: string | null;
  preview: { title: string | null; body: string | null; authorName: string | null; isDeleted: boolean };
}
interface BanItem {
  id: string;
  username: string;
  reason: string | null;
  until: string | null;
}
interface ModItem {
  userId: string;
  username: string;
}

type Tab = "reports" | "bans" | "mods" | "modmail";

export default function ModDashboard({ slug, communityId }: Props) {
  const [tab, setTab] = useState<Tab>("reports");
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [bans, setBans] = useState<BanItem[]>([]);
  const [mods, setMods] = useState<ModItem[]>([]);
  const [loading, setLoading] = useState(true);

  // ban form
  const [banUser, setBanUser] = useState("");
  const [banReason, setBanReason] = useState("");
  const [banDays, setBanDays] = useState("");
  const [modUser, setModUser] = useState("");
  const [err, setErr] = useState("");

  async function loadAll() {
    setLoading(true);
    const [r, b, m] = await Promise.all([
      api<{ reports: ReportItem[] }>("/api/reports"),
      api<{ bans: BanItem[] }>(`/api/communities/${slug}/bans`),
      api<{ mods: ModItem[] }>(`/api/communities/${slug}/mods`),
    ]);
    if (r.ok) setReports((r.data?.reports ?? []).filter((x) => x.communityId === communityId));
    if (b.ok) setBans(b.data?.bans ?? []);
    if (m.ok) setMods(m.data?.mods ?? []);
    setLoading(false);
  }
  useEffect(() => {
    loadAll();
  }, []);

  async function resolveReport(id: string, action: "resolve" | "dismiss", removeContent = false) {
    await api(`/api/reports/${id}`, { method: "PATCH", body: JSON.stringify({ action, removeContent }) });
    setReports((r) => r.filter((x) => x.id !== id));
  }

  async function doBan(e: Event) {
    e.preventDefault();
    setErr("");
    const payload: any = { username: banUser.trim() };
    if (banReason.trim()) payload.reason = banReason.trim();
    if (banDays.trim()) payload.days = Number(banDays);
    const { ok, data } = await api(`/api/communities/${slug}/ban`, { method: "POST", body: JSON.stringify(payload) });
    if (ok) {
      setBanUser(""); setBanReason(""); setBanDays("");
      loadAll();
    } else setErr((data as any)?.error ?? "BANに失敗しました");
  }
  async function unban(username: string) {
    await api(`/api/communities/${slug}/unban`, { method: "POST", body: JSON.stringify({ username }) });
    setBans((b) => b.filter((x) => x.username !== username));
  }
  async function addMod(e: Event) {
    e.preventDefault();
    setErr("");
    const { ok, data } = await api(`/api/communities/${slug}/mods`, { method: "POST", body: JSON.stringify({ username: modUser.trim() }) });
    if (ok) { setModUser(""); loadAll(); }
    else setErr((data as any)?.error ?? "追加に失敗しました");
  }
  async function removeMod(userId: string) {
    const { ok, data } = await api(`/api/communities/${slug}/mods/${userId}`, { method: "DELETE" });
    if (ok) setMods((m) => m.filter((x) => x.userId !== userId));
    else setErr((data as any)?.error ?? "解除に失敗しました");
  }

  const tabs: Array<[Tab, string, number]> = [
    ["reports", "通報", reports.length],
    ["bans", "BAN", bans.length],
    ["mods", "モデレーター", mods.length],
    ["modmail", "連絡", 0],
  ];

  return (
    <div class="moddash">
      <div class="moddash__head" role="tablist" aria-label="モデレーション">
        {tabs.map(([t, label, n]) => (
          <button
            type="button"
            key={t}
            role="tab"
            aria-selected={tab === t}
            class={`moddash__tab ${tab === t ? "is-active" : ""}`}
            onClick={() => setTab(t)}
          >
            {label}
            {n > 0 && <span class="moddash__count">{n}</span>}
          </button>
        ))}
      </div>

      {err && <p class="error" style="margin:8px 0">{err}</p>}
      {loading ? (
        <p class="muted" style="padding:16px">読み込み中…</p>
      ) : tab === "reports" ? (
        reports.length === 0 ? (
          <p class="muted" style="padding:16px">未対応の通報はありません</p>
        ) : (
          <div class="modlist">
            {reports.map((r) => (
              <div class="modcard" key={r.id}>
                <div class="modcard__meta">
                  <span class="modcard__type">{r.targetType === "post" ? "投稿" : "コメント"}</span>
                  <span class="modcard__reason">理由: {r.reason}</span>
                  {r.reporterName && <span class="muted">通報者: @{r.reporterName}</span>}
                </div>
                <div class="modcard__preview">
                  {r.preview.isDeleted ? (
                    <span class="muted">（削除済み）</span>
                  ) : (
                    <>
                      {r.preview.title && <strong>{r.preview.title}</strong>}
                      {r.preview.body && <p>{r.preview.body.slice(0, 200)}</p>}
                      {r.preview.authorName && <span class="muted">投稿者: @{r.preview.authorName}</span>}
                    </>
                  )}
                </div>
                <div class="modcard__actions">
                  <button type="button" class="btn btn--ghost btn--sm" onClick={() => resolveReport(r.id, "dismiss")}>却下</button>
                  <button type="button" class="btn btn--outline btn--sm" onClick={() => resolveReport(r.id, "resolve")}>解決</button>
                  {!r.preview.isDeleted && (
                    <button type="button" class="btn btn--sm btn--danger" onClick={() => resolveReport(r.id, "resolve", true)}>削除して解決</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === "bans" ? (
        <div>
          <form class="banform" onSubmit={doBan}>
            <label class="banform__field">
              <span class="banform__label">ユーザー</span>
              <MemberSuggestInput slug={slug} value={banUser} onChange={setBanUser} placeholder="ユーザー名で検索" required />
            </label>
            <label class="banform__field">
              <span class="banform__label">理由<span class="banform__opt">（任意）</span></span>
              <textarea
                class="banform__textarea"
                placeholder="BANの理由を記入（本人には通知されません）"
                value={banReason}
                rows={3}
                onInput={(e) => setBanReason((e.target as HTMLTextAreaElement).value)}
              />
            </label>
            <div class="banform__row">
              <label class="banform__field banform__field--days">
                <span class="banform__label">期間<span class="banform__opt">（日数・空=無期限）</span></span>
                <input type="number" placeholder="無期限" value={banDays} min={1} onInput={(e) => setBanDays((e.target as HTMLInputElement).value)} />
              </label>
              <button type="submit" class="btn btn--danger btn--sm banform__submit">BAN する</button>
            </div>
          </form>
          {bans.length === 0 ? (
            <p class="muted" style="padding:16px">BAN中のユーザーはいません</p>
          ) : (
            <div class="modlist">
              {bans.map((b) => (
                <div class="modrow" key={b.id}>
                  <span><strong>@{b.username}</strong>{b.reason ? ` — ${b.reason}` : ""}{b.until ? `（${new Date(b.until).toLocaleDateString()}まで）` : "（無期限）"}</span>
                  <button type="button" class="btn btn--ghost btn--sm" onClick={() => unban(b.username)}>解除</button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === "mods" ? (
        <div>
          <form class="modform" onSubmit={addMod}>
            <MemberSuggestInput slug={slug} value={modUser} onChange={setModUser} placeholder="ユーザー名で検索" required />
            <button type="submit" class="btn btn--sm btn--primary modform__submit">追加</button>
          </form>
          <div class="modlist">
            {mods.map((m) => (
              <div class="modrow" key={m.userId}>
                <span><strong>@{m.username}</strong></span>
                <button type="button" class="btn btn--ghost btn--sm" onClick={() => removeMod(m.userId)}>解除</button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div class="moddash__modmail">
          <Modmail slug={slug} />
        </div>
      )}
    </div>
  );
}
