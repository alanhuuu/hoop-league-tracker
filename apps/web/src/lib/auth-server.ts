import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { username } from "better-auth/plugins";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import type { Database } from "@courtside/db";
import { user, session, account, verification, rateLimit } from "@courtside/db/schema";
import { normalizeUsername, usernameAccountIdentifier } from "./username.ts";

interface AuthOptions {
  secret: string;
  baseURL: string;
  trustedIpHeader?: string;
}

export function createCourtsideAuth(db: Database, options: AuthOptions) {
  const trustedOrigin = new URL(options.baseURL).origin;
  return betterAuth({
    appName: "Courtside",
    secret: options.secret,
    baseURL: options.baseURL,
    trustedOrigins: [trustedOrigin],
    // Trust a client IP header only when the deployment proxy overwrites it.
    advanced: { ipAddress: { ipAddressHeaders: options.trustedIpHeader ? [options.trustedIpHeader] : [] } },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification, rateLimit },
      transaction: true,
    }),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      autoSignIn: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    disabledPaths: ["/sign-in/email", "/request-password-reset", "/reset-password", "/send-verification-email", "/verify-email", "/change-email"],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/sign-up/email": { window: 60, max: 5 },
        "/sign-in/username": { window: 60, max: 10 },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.request && !["GET", "HEAD", "OPTIONS"].includes(ctx.request.method) && ctx.headers?.get("origin") !== trustedOrigin) {
          throw new APIError("FORBIDDEN", { message: "Invalid request origin." });
        }
        if (ctx.path !== "/sign-up/email") return;
        const chosenUsername = normalizeUsername(ctx.body?.username);
        if (!chosenUsername) throw new APIError("BAD_REQUEST", { message: "Use 3–30 letters, numbers or underscores for your username." });
        return { context: { body: {
          ...ctx.body,
          username: chosenUsername,
          name: chosenUsername,
          email: usernameAccountIdentifier(chosenUsername),
        } } };
      }),
      after: createAuthMiddleware(async (ctx) => {
        const result = ctx.context.returned;
        if (ctx.path !== "/sign-in/username" || !isAPIError(result) || result.body?.code !== "INVALID_USERNAME_OR_PASSWORD") return;
        const chosenUsername = normalizeUsername(ctx.body?.username);
        if (!chosenUsername) return;
        // Let Better Auth verify credentials before classifying a failed sign-in.
        const existingUser = await ctx.context.adapter.findOne({
          model: "user",
          where: [{ field: "username", value: chosenUsername }],
        });
        throw new APIError("UNAUTHORIZED", existingUser
          ? { code: "INCORRECT_PASSWORD", message: "Incorrect password." }
          : { code: "ACCOUNT_NOT_FOUND", message: "No account associated with this username." });
      }),
    },
    plugins: [username({
      displayUsername: false,
      immutableUsername: true,
      usernameValidator: (value) => normalizeUsername(value) !== null,
    })],
  });
}
