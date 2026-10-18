import type { DB } from "../db";
import type { Auth } from "../lib/auth";
import type { User } from "../db/schema";

// Hono のコンテキスト型
export type AppEnv = {
  Bindings: CloudflareEnv;
  Variables: {
    db: DB;
    auth: Auth;
    user: User | null;
    sessionId: string | null;
  };
};
