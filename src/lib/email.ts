// 認証メール送信（Resend の HTTP API）。
// RESEND_API_KEY と MAIL_FROM が未設定なら、実送信せず認証リンクをログ出力（ローカル開発用）。

function verifyHtml(url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1a1a">
  <div style="max-width:480px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e5e5e5">
    <div style="padding:26px 28px">
      <h1 style="margin:0 0 10px;font-size:20px">メールアドレスの確認</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#444">cluchii へのご登録ありがとうございます。下のボタンからメールアドレスを確認してください。</p>
      <a href="${url}" style="display:inline-block;background:#5865F2;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:999px;font-size:15px">メールアドレスを確認する</a>
      <p style="margin:22px 0 0;font-size:12px;color:#888;line-height:1.6">ボタンが開けない場合は次のURLをブラウザに貼り付けてください:<br>${url}</p>
    </div>
    <div style="padding:14px 28px;border-top:1px solid #eee;font-size:12px;color:#999">心当たりがない場合はこのメールを破棄してください。</div>
  </div></body></html>`;
}

export async function sendVerificationMail(env: CloudflareEnv, to: string, url: string): Promise<void> {
  const key = (env as any).RESEND_API_KEY as string | undefined;
  const from = (env as any).MAIL_FROM as string | undefined;
  if (!key || !from) {
    // ローカル/未設定時: 実送信せず、認証リンクをログに出す
    console.log(`[email:dev] 認証リンク（${to}）: ${url}`);
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `cluchii <${from}>`,
        to: [to],
        subject: "cluchii — メールアドレスの確認",
        html: verifyHtml(url),
      }),
    });
    if (!res.ok) {
      console.error("[email] Resend 送信失敗:", res.status, await res.text().catch(() => ""), " link:", url);
    }
  } catch (e) {
    console.error("[email] 送信失敗:", e, " link:", url);
  }
}
