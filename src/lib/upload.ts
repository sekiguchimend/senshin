// 画像アップロードの共有ルール（サーバ・クライアント共通の単一ソース）。
// 最終的な正当性判定はサーバ /api/upload（マジックナンバー検証＋実バイト長）だが、
// クライアントでも同じ基準で事前チェックし、巨大/非対応ファイルを送信前に弾いて
// 無駄な転送と待ち時間をなくす。

export const MAX_UPLOAD_MB = 5;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

// 対応形式（UXの事前チェック用。申告 MIME は信用しきらず、最終判定はサーバのsniff）
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

// R2 キーから公開URLを組み立てる。base（PUBLIC_R2_PUBLIC_URL=CDN）があれば直接配信、
// 無ければ Worker 経由の /api/media にフォールバック。
export function mediaUrl(key: string | null | undefined, base?: string | null): string | null {
  if (!key) return null;
  return base ? `${base}/${key}` : `/api/media/${key}`;
}

// 問題があればエラーメッセージ、無ければ null を返す。
export function checkImageFile(file: File): string | null {
  if (file.size > MAX_UPLOAD_BYTES) return `ファイルサイズは${MAX_UPLOAD_MB}MBまでです`;
  if (file.type && !ALLOWED_TYPES.includes(file.type)) {
    return "対応形式は JPEG / PNG / GIF / WebP です";
  }
  return null;
}
