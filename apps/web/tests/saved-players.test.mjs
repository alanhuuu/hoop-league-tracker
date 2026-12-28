import assert from "node:assert/strict";
import test from "node:test";
import { createSavedPlayerHandlers } from "../src/lib/saved-player-handler.ts";
import { parseSavedPlayerId, parseSavedPlayerIds } from "../src/lib/saved-players.ts";

const origin = "https://courtside.test";
const request = (method, requestOrigin = origin) => new Request(`${origin}/api/saved-players/15`, {
  method, headers: requestOrigin ? { Origin: requestOrigin } : {},
});

test("saved-player IDs reject invalid paths and malformed server responses", () => {
  for (const id of ["0", "-1", "1.2", "01", "1e3", "2147483648", "NaN", ""]) assert.equal(parseSavedPlayerId(id), null);
  assert.equal(parseSavedPlayerId("2147483647"), 2147483647);
  assert.deepEqual(parseSavedPlayerIds([15, 15, 23]), [15, 23]);
  for (const response of [null, {}, ["15"], [NaN], [0], [1.2]]) assert.throws(() => parseSavedPlayerIds(response));
});

test("signed-out requests cannot read or mutate saves", async () => {
  const handle = createSavedPlayerHandlers({ getOrigin: () => origin, getUserId: async () => null,
    list: assert.fail, save: assert.fail, remove: assert.fail });
  for (const method of ["GET", "PUT", "DELETE"]) assert.equal((await handle(request(method), "15")).status, 401);
});

test("mutations reject missing and foreign origins before accessing an account", async () => {
  const handle = createSavedPlayerHandlers({ getOrigin: () => origin, getUserId: assert.fail,
    list: assert.fail, save: assert.fail, remove: assert.fail });
  for (const method of ["PUT", "DELETE"]) {
    for (const site of [null, "https://other.test"]) assert.equal((await handle(request(method, site), "15")).status, 403);
  }
});

test("only the authenticated user ID is passed to storage; responses are never cached", async () => {
  const calls = [];
  const handle = createSavedPlayerHandlers({ getOrigin: () => origin, getUserId: async () => "session-user",
    list: async (user) => { calls.push(["list", user]); return [15]; },
    save: async (user, player) => { calls.push(["save", user, player]); return player === 15; },
    remove: async (user, player) => { calls.push(["remove", user, player]); },
  });
  const response = await handle(request("GET"));
  assert.deepEqual(await response.json(), [15]);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await handle(request("PUT"), "15")).status, 200);
  assert.equal((await handle(request("PUT"), "23")).status, 404);
  assert.equal((await handle(request("DELETE"), "15")).status, 200);
  assert.equal((await handle(request("PUT"), "0")).status, 400);
  assert.deepEqual(calls, [["list", "session-user"], ["save", "session-user", 15], ["save", "session-user", 23], ["remove", "session-user", 15]]);
});

test("storage errors produce a retryable response without leaking details", async () => {
  const handle = createSavedPlayerHandlers({ getOrigin: () => origin, getUserId: async () => { throw new Error("private database details"); },
    list: assert.fail, save: assert.fail, remove: assert.fail });
  const response = await handle(request("GET"));
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes("private database details"));
});
