import { customAlphabet } from "nanoid";
import { marked } from "marked";
import { FilterXSS } from "xss";

// URL安全なID生成（衝突しにくい12文字）
const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const nano = customAlphabet(alphabet, 12);

export function genId(prefix?: string): string {
  const id = nano();
  return prefix ? `${prefix}_${id}` : id;
}

// アップロード済み画像キーが、その利用者自身のものか検証する。
// アップロードは `uploads/{userId}/{id}.{ext}` 形式でキーを生成するため、
// 投稿・ストーリー作成時に他人のキー（別userIdのオブジェクト）を参照させない。
export function ownsUploadKey(key: string | null | undefined, userId: string): boolean {
  if (!key) return false;
  return /^uploads\/[^/]+\/[0-9A-Za-z]+\.(jpg|jpeg|png|gif|webp)$/.test(key) && key.startsWith(`uploads/${userId}/`);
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
// marked で HTML 化した後、実績のあるサニタイザ（js-xss）でホワイトリスト適用する。
// 正規表現による自前サニタイズはパーサ差分で回避されうるため、トークナイズを行う
// ライブラリに置き換えている（Cloudflare Workers で動作、DOM 非依存）。
// URL スキーム判定は従来の強固な isDangerousUrl を流用する。
// =====================================================================
marked.setOptions({ gfm: true, breaks: true });

// 許可タグと属性のホワイトリスト。これ以外のタグは中身テキストを残しつつ除去。
const XSS_WHITELIST: Record<string, string[]> = {
  p: [], br: [], strong: [], em: [], b: [], i: [], u: [], s: [], del: [],
  ul: [], ol: [], li: [], blockquote: [], code: [], pre: [],
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], hr: [],
  a: ["href", "title", "rel", "target"], img: ["src", "alt", "title"],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [],
};

const xssFilter = new FilterXSS({
  whiteList: XSS_WHITELIST,
  stripIgnoreTag: true, // 非許可タグは除去
  stripIgnoreTagBody: ["script", "style"], // これらは中身ごと除去
  allowCommentTag: false, // HTMLコメントを除去（mXSS対策）
  // href/src の危険スキーム（javascript:, data: 等。エンティティ難読化を含む）を遮断
  onTagAttr: (_tag, name, value) => {
    if ((name === "href" || name === "src") && isDangerousUrl(value)) return "";
    return undefined; // 既定処理（値のエスケープ）に委ねる
  },
});

export function sanitizeHtml(html: string): string {
  const out = xssFilter.process(html);
  // 外部リンクに安全属性を付与（タブナビング/リファラ漏れ/SEO対策）
  return out.replace(/<a\s/gi, '<a rel="noopener noreferrer nofollow" target="_blank" ');
}

export function renderMarkdown(src: string): string {
  const html = marked.parse(src, { async: false }) as string;
  return sanitizeHtml(html);
}

// URL 属性(href/src)が危険なスキームか判定する。
// 制御文字・空白・HTMLエンティティでの難読化（例: "java\tscript:", "java&#9;script:"）を
// 復号・除去してからスキームを検査し、http/https/mailto と相対URL・アンカーのみ許可する。
export function isDangerousUrl(value: string): boolean {
  let v = value
    // 数値・16進エンティティを復号（タブ/改行の挿入による難読化を無効化）
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&tab;|&newline;|&colon;/gi, " ");
  // 制御文字・空白をすべて除去（ブラウザはスキーム解釈前にこれらを取り除くため）
  v = v.replace(/[\x00-\x20\x7f]/g, "").toLowerCase();
  const m = v.match(/^([a-z][a-z0-9+.-]*):/);
  if (!m) return false; // 相対URL・アンカー・クエリなどはスキームなし→安全
  return !["http", "https", "mailto"].includes(m[1]);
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

// FTS5 (trigram) 用のクエリ文字列を生成。任意の部分文字列を 1 フレーズとして検索する。
// trigram は 3 文字以上でインデックスが効くため、3 文字未満は null を返し呼び出し側でフォールバックする。
export function ftsMatch(q: string): string | null {
  const t = q.trim();
  if (t.length < 3) return null;
  return `"${t.replace(/"/g, '""')}"`;
}
