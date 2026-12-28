// RUN_DATABASE_TESTS=1 node --env-file=../../.env.example --test tests/auth.integration.test.mjs
// All records live in a temporary schema, removed after the test.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("username/password accounts, private cross-session saves, validation and sign-out", {
  skip: process.env.RUN_DATABASE_TESTS !== "1", timeout: 30_000,
}, async () => {
  const { createDb, eq, sql } = await import("@courtside/db");
  const { user, account, playerSeasonStats, savedPlayers, rateLimit } = await import("@courtside/db/schema");
  const { createCourtsideAuth } = await import("../src/lib/auth-server.ts");
  const { listSavedPlayers, savePlayer, removeSavedPlayer } = await import("../src/lib/saved-player-service.ts");
  const admin = createDb(process.env.DATABASE_URL);
  const schema = `test_auth_${randomBytes(8).toString("hex")}`;
  const password = randomBytes(24).toString("base64");
  let db;
  try {
    await admin.execute(sql.raw(`CREATE SCHEMA "${schema}"`));
    const databaseURL = new URL(process.env.DATABASE_URL);
    databaseURL.searchParams.set("options", `-c search_path=${schema}`);
    db = createDb(databaseURL.toString());
    for (const filename of ["0000_initial_schema.sql", "0001_accounts_and_saved_players.sql", "0002_username_password.sql"]) {
      const migration = await readFile(new URL(`../../../packages/db/drizzle/${filename}`, import.meta.url), "utf8");
      for (const statement of migration.replaceAll('"public".', `"${schema}".`).split("--> statement-breakpoint")) {
        if (statement.trim()) await db.execute(sql.raw(statement));
      }
    }
    await db.insert(playerSeasonStats).values({ playerId: 15, playerName: "Test player", leagueId: 290, season: "2026-27", teamName: "Test team", gamesPlayed: 1, totals: {}, averages: {} });
    const baseURL = "http://localhost:3000";
    const auth = createCourtsideAuth(db, { secret: randomBytes(48).toString("base64"), baseURL });
    const headers = { Origin: baseURL, "Content-Type": "application/json" };
    const cookiesFor = (response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
    const post = (path, body, extraHeaders = {}) => auth.handler(new Request(`${baseURL}/api/auth${path}`, {
      method: "POST", headers: { ...headers, ...extraHeaders }, body: JSON.stringify(body),
    }));
    async function register(username, extra = {}) {
      return post("/sign-up/email", { username, password, name: "Ignored", email: "ignored@example.test", ...extra });
    }
    async function sessionFor(cookies) { return auth.api.getSession({ headers: new Headers({ Cookie: cookies }) }); }

    const created = await register("First_User");
    assert.equal(created.status, 200);
    const firstCookies = cookiesFor(created);
    const firstSession = await sessionFor(firstCookies);
    assert.equal(firstSession?.user.username, "first_user");
    assert.equal(firstSession?.user.email, "first_user@users.courtside.invalid");
    assert.equal((await register("FIRST_USER")).status, 400, "username uniqueness is case-insensitive");
    await savePlayer(db, firstSession.user.id, 15);
    await savePlayer(db, firstSession.user.id, 15);
    assert.deepEqual(await listSavedPlayers(db, firstSession.user.id), [15]);
    assert.equal(await savePlayer(db, firstSession.user.id, 999999), false);

    const signedIn = await post("/sign-in/username", { username: "FIRST_USER", password });
    assert.equal(signedIn.status, 200);
    const secondCookies = cookiesFor(signedIn);
    const secondSession = await sessionFor(secondCookies);
    assert.equal(secondSession.user.id, firstSession.user.id);
    assert.deepEqual(await listSavedPlayers(db, secondSession.user.id), [15]);
    assert.notEqual(secondSession.session.id, firstSession.session.id);

    const other = await register("other_user");
    assert.equal(other.status, 200);
    const otherSession = await sessionFor(cookiesFor(other));
    assert.deepEqual(await listSavedPlayers(db, otherSession.user.id), []);
    await removeSavedPlayer(db, otherSession.user.id, 15);
    assert.deepEqual(await listSavedPlayers(db, firstSession.user.id), [15]);
    const credentials = await db.select({ password: account.password }).from(account);
    assert.equal(credentials.length, 2);
    assert.ok(credentials.every((entry) => entry.password && entry.password !== password), "passwords must be stored hashed");
    assert.ok(credentials[0].password !== credentials[1].password, "identical passwords receive independent salts");

    const wrong = await post("/sign-in/username", { username: "first_user", password: "incorrect-password" });
    const unknown = await post("/sign-in/username", { username: "unknown_user", password });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(await wrong.json(), { code: "INCORRECT_PASSWORD", message: "Incorrect password." });
    assert.deepEqual(await unknown.json(), { code: "ACCOUNT_NOT_FOUND", message: "No account associated with this username." });
    assert.equal(cookiesFor(wrong), "");
    assert.equal(cookiesFor(unknown), "");
    const shortWrong = await post("/sign-in/username", { username: "FIRST_USER", password: "bad" });
    assert.equal(shortWrong.status, 401);
    assert.equal((await shortWrong.json()).code, "INCORRECT_PASSWORD");
    assert.equal(cookiesFor(shortWrong), "");
    for (const body of [{ username: "bad name", password }, { password }, { username: "short_pass", password: "short" }]) {
      await db.delete(rateLimit);
      const response = await post("/sign-up/email", { name: "Ignored", email: "ignored@example.test", ...body });
      assert.equal(response.status, 400);
    }
    const rename = await post("/update-user", { username: "new_user" }, { Cookie: secondCookies });
    assert.ok(rename.status >= 400, "usernames cannot be changed to detach them from their internal identity");
    assert.equal((await sessionFor(secondCookies)).user.username, "first_user");

    await removeSavedPlayer(db, secondSession.user.id, 15);
    await removeSavedPlayer(db, secondSession.user.id, 15);
    assert.deepEqual(await listSavedPlayers(db, firstSession.user.id), []);
    await savePlayer(db, firstSession.user.id, 15);
    const out = await post("/sign-out", {}, { Cookie: firstCookies });
    assert.equal(out.status, 200);
    assert.equal(await sessionFor(firstCookies), null);
    assert.ok(await sessionFor(secondCookies));
    assert.deepEqual(await listSavedPlayers(db, secondSession.user.id), [15]);

    const foreign = await post("/sign-in/username", { username: "first_user", password }, { Origin: "https://other.test" });
    assert.equal(foreign.status, 403);
    for (const path of ["/sign-in/email", "/sign-in/magic-link", "/request-password-reset", "/send-verification-email"]) {
      assert.equal((await post(path, { email: "unused@example.test", password })).status, 404, `${path} is unavailable`);
    }
    await db.delete(rateLimit);
    for (let i = 0; i < 10; i++) assert.equal((await post("/sign-in/username", { username: "unknown_user", password })).status, 401);
    const limited = await post("/sign-in/username", { username: "unknown_user", password });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("x-retry-after"));
    await db.delete(user).where(eq(user.id, secondSession.user.id));
    assert.deepEqual(await db.select().from(savedPlayers), [], "account deletion cascades to personal saves");
  } finally {
    if (db) await db.$client.end();
    await admin.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
    await admin.$client.end();
  }
});
