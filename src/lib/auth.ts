import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createDb, schema } from "../db";
import { sendVerificationMail } from "./email";

// Better Auth インスタンスをリクエストごとに生成する。
// Cloudflare Workers では D1/シークレットがリクエストスコープの env から来るため、
// モジュールトップでシングルトンにできない。
export function createAuth(env: CloudflareEnv) {
  const db = createDb(env.DB);

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL || env.PUBLIC_APP_URL,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // メール認証必須（未認証はログイン不可）
      requireEmailVerification: true,
      minPasswordLength: 8,
    },
    // メールアドレス確認（Cloudflare Email Sending で送信）
    emailVerification: {
      sendOnSignUp: true,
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
          required: true,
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
