import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, username } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import { createRestD1 } from "./db/rest-d1.ts";
import { authSchema } from "./db/auth-schema.ts";
import type { Env } from "./env.ts";

export function createAuth(env: Env) {
  const baseUrl = new URL(env.BETTER_AUTH_URL);
  const trustedOrigins = new Set([
    baseUrl.origin,
    ...(env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ]);
  if (baseUrl.hostname === "localhost" || baseUrl.hostname === "127.0.0.1") {
    trustedOrigins.add("http://localhost:5173");
    trustedOrigins.add("http://127.0.0.1:5173");
    trustedOrigins.add("http://localhost:8787");
    trustedOrigins.add("http://127.0.0.1:8787");
    trustedOrigins.add("http://localhost:8790");
    trustedOrigins.add("http://127.0.0.1:8790");
  }

  return betterAuth({
    appName: "Biblioteca",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    disabledPaths: ["/admin/set-role", "/admin/update-user"],
    trustedOrigins: () => [...trustedOrigins],
    database: drizzleAdapter(drizzle(createRestD1(env)), {
      provider: "sqlite",
      schema: authSchema,
    }),
    emailAndPassword: { enabled: true },
    plugins: [
      username({
        minUsernameLength: 6,
        maxUsernameLength: 6,
        usernameValidator: (value) => /^\d{6}$/.test(value),
        immutableUsername: true,
      }),
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
    ],
    user: {
      additionalFields: {
        cin: { type: "string", required: false, input: false },
        phone: { type: "string", required: false, input: true },
        degree: { type: "number", required: false, defaultValue: 0, input: false },
      },
    },
  });
}