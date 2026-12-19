import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { createDb, schema } from "../db";
import { sendVerificationMail, sendResetMail } from "./email";

// 設定済みのソーシャルプロバイダ（環境変数がある場合のみ有効化）
function socialProvidersFrom(env: CloudflareEnv) {
  const providers: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    providers.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    providers.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  return providers;
}

// メールのローカル部からユーザー名候補を作る（ソーシャルログインで username 未指定のとき）
function usernameFromEmail(email: string): string {
  const base = (email.split("@")[0] || "user").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 14) || "user";
  const suffix = Math.abs(hashStr(email)).toString(36).slice(0, 5);
  return `${base}_${suffix}`;
}
function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

// Better Auth インスタンスをリクエストごとに生成する。
// Cloudflare Workers では D1/シークレットがリクエストスコープの env から来るため、
// モジュールトップでシングルトンにできない。
export function createAuth(env: CloudflareEnv) {
  const db = createDb(env.DB);
  const socialProviders = socialProvidersFrom(env);
  // メール送信（Resend）が構成済みか。未設定ならメール認証を要求しない。
  const emailConfigured = !!((env as any).RESEND_API_KEY && (env as any).MAIL_FROM);

  return betterAuth({
    ...(Object.keys(socialProviders).length ? { socialProviders } : {}),
    // 二要素認証（TOTP）。/api/auth/two-factor/* を提供し、2FA 有効時はログインで
    // twoFactorRedirect を返す。バックアップコードは BETTER_AUTH_SECRET で暗号化。
    plugins: [twoFactor({ issuer: "Clutchii" })],
    databaseHooks: {
      user: {
        create: {
          // ソーシャルログイン等で username が無い場合はメールから自動生成する。
          // 衝突したらサフィックスを付けて一意になるまで採番（登録失敗を防ぐ）。
          before: async (u: any) => {
            if (u.username) return { data: u };
            const base = usernameFromEmail(u.email ?? "user@local");
            let candidate = base;
            for (let i = 1; i <= 50; i++) {
              const exists = await db
                .select({ id: schema.user.id })
                .from(schema.user)
                .where(eq(schema.user.username, candidate))
                .limit(1);
              if (!exists.length) break;
              candidate = base.slice(0, 14) + i;
            }
            return { data: { ...u, username: candidate } };
          },
        },
      },
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL || env.PUBLIC_APP_URL,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        twoFactor: schema.twoFactor,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // メール送信（Resend）が設定済みのときのみメール認証を必須にする。
      // 未設定の環境では認証メールを送れず詰むため、登録時に即ログインさせる。
      requireEmailVerification: emailConfigured,
      minPasswordLength: 8,
      // パスワードリセット（忘れた場合）: リセットリンクをメール送信
      sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) => {
        await sendResetMail(env, user.email, url);
      },
      // リセット完了時に当該ユーザーの既存セッションを全て失効（盗まれたセッション対策）
      onPasswordReset: async ({ user }: { user: { id: string } }) => {
        await db.delete(schema.session).where(eq(schema.session.userId, user.id));
      },
    },
    // メールアドレス確認（Resend で送信。未設定時は送らない）
    emailVerification: {
      sendOnSignUp: emailConfigured,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendVerificationMail(env, user.email, url);
      },
    },
    // 登録時に username を必須の追加フィールドとして受け取る
    user: {
      additionalFields: {
        username: {
          type: "string",
          // ソーシャルログインでは未指定のことがあるため false（メール登録はフォームで必須）。
          // 未指定時は databaseHooks でメールから自動生成する。
          required: false,
          input: true,
        },
        bio: {
          type: "string",
          required: false,
          input: true,
        },
      },
      // メールアドレス変更: 現在のメール宛に承認リンクを送る
      changeEmail: {
        enabled: true,
        sendChangeEmailVerification: async ({ user, url }: { user: { email: string }; url: string }) => {
          await sendVerificationMail(env, user.email, url);
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30日
      updateAge: 60 * 60 * 24, // 1日ごとに更新
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    advanced: {
      // CSRF 対策・Cookie 安全設定
      useSecureCookies: (env.PUBLIC_APP_URL || "").startsWith("https"),
      defaultCookieAttributes: {
        sameSite: "lax",
        httpOnly: true,
      },
    },
    trustedOrigins: [env.PUBLIC_APP_URL].filter(Boolean),
  });
}

export type Auth = ReturnType<typeof createAuth>;
