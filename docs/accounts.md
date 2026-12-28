# Accounts and saved players

Browsing is public. Create an account with a username and password, then sign in
on any browser or device to access the same saved players. Registration and
sign-in have only those two fields. No email address, email service, verification
step or two-factor authentication is required.

Star players in the leaderboard or drawer and use **Starred only** to filter the
table. Saves live in PostgreSQL and refresh when returning to a tab. Clicking a
star while signed out carries the player through sign-in or account creation and
finishes saving afterward.

## Setup

1. Build `packages/db` and apply its migrations to the same `DATABASE_URL` as the
   web app. For an existing `apps/web/.env.local`, run from `packages/db`:
   `node --env-file=../../apps/web/.env.local node_modules/drizzle-kit/bin.cjs migrate`.
2. Add `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` to `apps/web/.env.local` using
   `.env.example`. Generate the secret with `openssl rand -base64 32` and keep it
   private. For local development, use `BETTER_AUTH_URL=http://localhost:3000`.
3. Start the app, select **Sign in**, then **New here? Create account**. Use the
   same hostname and port as `BETTER_AUTH_URL`.

For deployment, use the site's HTTPS origin and a persistent secret shared by
all app instances. The existing application and PostgreSQL database are the only
required services.

## Credentials and sessions

[Better Auth's username plugin](https://better-auth.com/docs/plugins/username)
provides username/password authentication using its existing password hashing
and database session handling. Passwords are salted and hashed by the library;
no plaintext passwords are stored. Usernames are case-insensitive and must use
3–30 letters, numbers or underscores. Passwords must have 8–128 characters.
Usernames cannot be changed after registration.

Sign-in errors appear inline in red: a blank username prompts “Enter username,”
an unknown username shows “No account associated with this username,” and a
wrong password shows “Incorrect password.” Password length guidance applies
when creating an account; sign-in checks any nonempty password against the
stored credentials. The submit button is disabled and grayed out until both
username and password are entered; a username containing only spaces is empty.

Sessions last up to thirty days and renew with activity. Signing out revokes the
current device's session while other devices remain signed in. Account deletion
cascades to sessions and saves; there is no account-deletion screen or automated
password recovery in this version.

The auth library's required email-shaped field uses an internal identifier at
`users.courtside.invalid`, derived from the normalized username. No real email
address is collected or used. The server enforces this identity when registering
an account, regardless of client-supplied name or email values. Email sign-in,
verification and email password-reset routes are disabled.

Auth requests use database-backed limits: five registration requests and ten
username sign-in attempts per minute per resolved client address. Every HTTP
mutation requires the configured site's origin. Set `AUTH_TRUSTED_IP_HEADER`
only to a header your deployment proxy guarantees to replace, following
[Better Auth's IP configuration](https://better-auth.com/docs/concepts/rate-limit).
Leave it blank for a direct local server; requests then share a per-path limit.

## Saved-player API and data

- `GET /api/saved-players` returns the signed-in user's player IDs.
- `PUT /api/saved-players/{id}` saves a known player.
- `DELETE /api/saved-players/{id}` removes the save.

Mutations are idempotent and require the configured same-site origin. Every
endpoint validates the session on the server; clients never supply a user ID.
Responses are never cached, and the browser rolls back failed save changes.

Save keys include user, league `290`, season `2026-27` and player ID.
Cross-season identity is not assumed. Ingestion does not change personal data.
Saved IDs are retained if a player disappears from the current leaderboard, but
only available players appear in its filtered table.

`0001_accounts_and_saved_players.sql` creates personal-data tables and
`0002_username_password.sql` adds a unique username field. Both are additive,
preserving existing statistics and saves. Existing email-only accounts are not
assigned passwords automatically; their data is retained.

## Verification

Run `npm test`, `npm run typecheck`, and `npm run build` from `apps/web`.
The database integration check creates and removes a temporary schema:

```sh
RUN_DATABASE_TESTS=1 node --env-file=../../.env.example --test tests/auth.integration.test.mjs
```

It verifies registration, username uniqueness, password hashing, invalid
credentials, independent sessions, private/idempotent saves, sign-out, origin
checks, rate limits, disabled email routes and account-deletion cleanup.

With the app and Chrome debugger on port 9333, run:

```sh
node --env-file=.env.local tests/browser/saved-players.mjs
```

This checks account creation, wrong-password handling, sign-in/save continuation,
independent browser contexts, account isolation, drawer/filter state, rollback,
mobile layout and sign-out. It saves screenshots under
`/private/tmp/courtside-saved-players` and removes its test accounts.
