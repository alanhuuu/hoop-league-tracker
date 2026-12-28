/** One canonical identity for registration, sign-in and uniqueness. */
export function normalizeUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const username = value.trim().toLowerCase();
  return /^[a-z0-9_]{3,30}$/.test(username) ? username : null;
}

// Better Auth's credential model requires an email-shaped identifier. This
// reserved, non-deliverable address is internal; no email is collected or sent.
export function usernameAccountIdentifier(username: string): string {
  return `${username}@users.courtside.invalid`;
}
