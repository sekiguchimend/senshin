// 認証メール送信（Resend の HTTP API）。
// RESEND_API_KEY と MAIL_FROM が未設定なら、実送信せず認証リンクをログ出力（ローカル開発用）。

function verifyHtml(url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1a1a">
  <div style="max-width:480px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e5e5e5">
    <div style="padding:26px 28px">
      <h1 style="margin:0 0 10px;font-size:20px">メールアドレスの確認</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#444">Clutchii へのご登録ありがとうございます。下のボタンからメールアドレスを確認してください。</p>
      <a href="${url}" style="display:inline-block;background:#5865F2;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:999px;font-size:15px">メールアドレスを確認する</a>
      <p style="margin:22px 0 0;font-size:12px;color:#888;line-height:1.6">ボタンが開けない場合は次のURLをブラウザに貼り付けてください:<br>${url}</p>
    </div>
    <div style="padding:14px 28px;border-top:1px solid #eee;font-size:12px;color:#999">心当たりがない場合はこのメールを破棄してください。</div>
  </div></body></html>`;
}

function resetHtml(url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1a1a">
  <div style="max-width:480px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e5e5e5">
    <div style="padding:26px 28px">
      <h1 style="margin:0 0 10px;font-size:20px">パスワードの再設定</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#444">下のボタンから新しいパスワードを設定してください。心当たりがない場合はこのメールを破棄してください。</p>
      <a href="${url}" style="display:inline-block;background:#5865F2;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:999px;font-size:15px">パスワードを再設定する</a>
      <p style="margin:22px 0 0;font-size:12px;color:#888;line-height:1.6">ボタンが開けない場合は次のURLをブラウザに貼り付けてください:<br>${url}</p>
    </div>
    <div style="padding:14px 28px;border-top:1px solid #eee;font-size:12px;color:#999">このリンクは一定時間で失効します。</div>
  </div></body></html>`;
}

async function sendMail(env: CloudflareEnv, to: string, subject: string, html: string, devLabel: string, link: string): Promise<void> {
  const key = (env as any).RESEND_API_KEY as string | undefined;
  const from = (env as any).MAIL_FROM as string | undefined;
  // ローカル開発判定: BETTER_AUTH_URL が localhost を指すか、アプリ URL が http://。
  // wrangler.toml の [vars] により PUBLIC_APP_URL/MAIL_FROM はローカルにも読み込まれ
  // 「メール構成済み」扱いになるため、BETTER_AUTH_URL(.dev.vars) で実環境を判別する。
  const authUrl = ((env as any).BETTER_AUTH_URL || "") as string;
  const appUrl = (env.PUBLIC_APP_URL || "") as string;
  const isDev = /localhost|127\.0\.0\.1/.test(authUrl) || appUrl.startsWith("http://");
  // ローカル開発では実送信せずリンクをログ出力（Resend のドメイン/宛先制限を回避し検証可能に）。
  // 本番ではトークン付きリンクを絶対にログへ残さない。
  if (isDev) {
    console.log(`[email:dev] ${devLabel}（${to}）: ${link}`);
    return;
  }
  if (!key || !from) {
    console.error(`[email] 送信先未設定のためメールを送れませんでした（${to} / ${subject}）`);
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `Clutchii <${from}>`, to: [to], subject, html }),
    });
    if (!res.ok) {
      // トークン付きリンクはログに残さない（宛先・ステータスのみ）
      console.error("[email] Resend 送信失敗:", res.status, "to:", to, "subject:", subject);
    }
  } catch (e) {
    console.error("[email] 送信失敗:", (e as Error)?.message ?? "unknown", "to:", to);
  }
}

export async function sendVerificationMail(env: CloudflareEnv, to: string, url: string): Promise<void> {
  await sendMail(env, to, "Clutchii — メールアドレスの確認", verifyHtml(url), "認証リンク", url);
}

export async function sendResetMail(env: CloudflareEnv, to: string, url: string): Promise<void> {
  await sendMail(env, to, "Clutchii — パスワードの再設定", resetHtml(url), "リセットリンク", url);
}
