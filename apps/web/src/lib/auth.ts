import "server-only";
import { getDb } from "@/lib/db";
import { createCourtsideAuth } from "@/lib/auth-server";

let auth: ReturnType<typeof createCourtsideAuth> | undefined;

export function getAuth() {
  if (auth) return auth;
  const secret = process.env.BETTER_AUTH_SECRET;
  const baseURL = process.env.BETTER_AUTH_URL;
  if (!secret || secret.length < 32 || !baseURL) {
    throw new Error("Configure BETTER_AUTH_SECRET and BETTER_AUTH_URL before enabling sign-in.");
  }
  const origin = new URL(baseURL);
  if (process.env.NODE_ENV === "production" && origin.protocol !== "https:") {
    throw new Error("BETTER_AUTH_URL must use HTTPS in production.");
  }
  auth = createCourtsideAuth(getDb(), {
    secret,
    baseURL,
    trustedIpHeader: process.env.AUTH_TRUSTED_IP_HEADER || undefined,
  });
  return auth;
}
