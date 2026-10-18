import { customAlphabet } from "nanoid";
import { marked } from "marked";

// URL安全なID生成（衝突しにくい12文字）
const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const nano = customAlphabet(alphabet, 12);

export function genId(prefix?: string): string {
  const id = nano();
  return prefix ? `${prefix}_${id}` : id;
}

// Reddit風 hot スコア。スコアと経過時間から算出。
// score が高いほど・新しいほど上位になる。
export function hotScore(score: number, createdAt: Date): number {
  const order = Math.log10(Math.max(Math.abs(score), 1));
  const sign = score > 0 ? 1 : score < 0 ? -1 : 0;
  const epochSeconds = createdAt.getTime() / 1000;
  // Reddit基準 (2005-12-08) からの秒数
  const seconds = epochSeconds - 1134028003;
  return Number((sign * order + seconds / 45000).toFixed(7));
}

// =====================================================================
// Markdown サニタイズ / XSS 対策
// marked で HTML 化した後、危険なタグ・属性を素朴に除去する。
// （本番ではより厳密なサニタイザ導入を推奨。ここは依存を増やさない簡易版）
// =====================================================================
marked.setOptions({ gfm: true, breaks: true });

export function renderMarkdown(src: string): string {
  const html = marked.parse(src, { async: false }) as string;
  return sanitizeHtml(html);
}

// 許可するタグのホワイトリスト
const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "em", "b", "i", "u", "s", "del",
  "ul", "ol", "li", "blockquote", "code", "pre",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr",
  "a", "img", "table", "thead", "tbody", "tr", "th", "td",
]);

export function sanitizeHtml(html: string): string {
  // script / style / iframe 等のブロックを中身ごと除去
  let out = html.replace(
    /<\s*(script|style|iframe|object|embed|form|input|textarea|link|meta)[\s\S]*?<\s*\/\s*\1\s*>/gi,
    "",
  );
  // 自己完結の危険タグ
  out = out.replace(/<\s*(script|style|iframe|object|embed|link|meta|input)[^>]*\/?>/gi, "");

  // 各タグを検査し、非許可タグは除去、危険属性(on*, javascript:)を剥がす
  out = out.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (match, tagName: string, attrs: string) => {
    const tag = tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";

    // 閉じタグはそのまま
    if (match.startsWith("</")) return `</${tag}>`;

    // 属性フィルタ: href/src/alt/title のみ許可し、javascript: を禁止
    const safeAttrs: string[] = [];
    const attrRe = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(attrs)) !== null) {
      const name = m[1].toLowerCase();
      const value = m[3] ?? m[4] ?? "";
      if (name.startsWith("on")) continue;
      if (!["href", "src", "alt", "title"].includes(name)) continue;
      const v = value.trim().toLowerCase();
      if (v.startsWith("javascript:") || v.startsWith("data:") || v.startsWith("vbscript:"))
        continue;
      safeAttrs.push(`${name}="${escapeHtml(value)}"`);
    }
    // 外部リンクは安全属性を付与
    if (tag === "a") safeAttrs.push('rel="noopener noreferrer nofollow"', 'target="_blank"');
    return `<${tag}${safeAttrs.length ? " " + safeAttrs.join(" ") : ""}>`;
  });

  return out;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function timeAgo(date: Date): string {
  const sec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (sec < 60) return `${sec}秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}分前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}時間前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}日前`;
  const month = Math.floor(day / 30);
  if (month < 12) return `${month}ヶ月前`;
  return `${Math.floor(month / 12)}年前`;
}
