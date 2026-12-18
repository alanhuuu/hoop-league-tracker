// With the app and Chrome (--remote-debugging-port=9333) running:
// node tests/browser/game-details.mjs
import assert from "node:assert/strict";
import { scheduleDate } from "../../src/lib/games.ts";
import { parseGameDetailsResponse } from "../../src/lib/game-details.ts";

const appUrl = process.env.GAMES_APP_URL ?? "http://127.0.0.1:3000";
const browserUrl = process.env.GAMES_BROWSER_URL ?? "http://127.0.0.1:9333";
const tab = await (await fetch(`${browserUrl}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
const requested = [];
let mode = "live";
let held;
const fixture = [18328, 18329].map((contestId, index) => ({
  contestId, round: 8, time: "2026-12-16T23:30:00Z", firstTeamId: 4851, secondTeamId: 4854,
  firstTeamName: "Fixture home", secondTeamName: `Fixture away ${index + 1}`,
  gameStatus: "completed", score: null, winnerId: null, firstTeam: null, secondTeam: null, playersByTeam: [],
}));

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function fulfill(requestId, body, responseCode = 200) {
  return send("Fetch.fulfillRequest", { requestId, responseCode,
    responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    body: Buffer.from(JSON.stringify(body)).toString("base64") });
}
ws.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry?.reject(new Error(JSON.stringify(message.error))) : entry?.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
  if (message.method !== "Fetch.requestPaused") return;
  const { requestId, request } = message.params;
  const match = new URL(request.url).pathname.match(/^\/api\/games\/(\d+)$/);
  if (match) requested.push(Number(match[1]));
  let action;
  if (mode === "live") action = send("Fetch.continueRequest", { requestId });
  else if (!match) action = fulfill(requestId, fixture);
  else if (mode === "hold") { held = requestId; return; }
  else if (mode === "error") action = fulfill(requestId, { error: "Unavailable" }, 500);
  else if (mode === "not-found") action = fulfill(requestId, { error: "Game not found" }, 404);
  else {
    const game = fixture.find((row) => row.contestId === Number(match[1])) ?? fixture[0];
    action = fulfill(requestId, { ...game,
      ...(mode === "mismatched" ? { contestId: 999 } : {}),
      ...(mode === "upcoming" ? { gameStatus: "unplayed" } : {}),
      ...(mode === "postponed" ? { gameStatus: "postponed" } : {}),
    });
  }
  action.catch((error) => {
    // Navigation and React's development cleanup can cancel an intercepted fetch.
    if (!error.message.includes("Invalid InterceptionId")) errors.push(error.message);
  });
});
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(expression) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${expression}`);
}
async function navigate(path) { await send("Page.navigate", { url: `${appUrl}${path}` }); }
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); }
async function scheduleReady() { await until("document.querySelector('.schedule-list')?.getAttribute('aria-busy') === 'false'"); }
async function detailsReady(contestId) {
  await until(`!!document.querySelector('.game-details-setup pre') && JSON.parse(document.querySelector('.game-details-setup pre').textContent).contestId === ${contestId}`);
}
async function verifySelection(date, team) {
  await scheduleReady();
  assert.equal(await evaluate("document.querySelector('[data-selected]')?.dataset.date"), date);
  assert.equal(await evaluate("new URLSearchParams(location.search).get('team')"), team);
}

try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setTimezoneOverride", { timezoneId: "America/Los_Angeles" });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/games*", requestStage: "Request" }] });

  // Compare clicked cards with the real endpoint, rather than only mocked data.
  const schedule = await (await fetch(`${appUrl}/api/games`)).json();
  assert.ok(schedule.length >= 2, "At least two stored games are needed for live verification");
  for (const game of schedule.slice(0, 2)) {
    const date = scheduleDate(game.time);
    await navigate(`/games?date=${date}`);
    await scheduleReady();
    assert.ok(await evaluate(`document.querySelector('[data-game-id="${game.contestId}"]').getAttribute('href').startsWith('/games/${game.contestId}?')`));
    await click(`[data-game-id="${game.contestId}"]`);
    await detailsReady(game.contestId);
    const expected = parseGameDetailsResponse(await (await fetch(`${appUrl}/api/games/${game.contestId}`)).json(), game.contestId);
    assert.deepEqual(await evaluate("JSON.parse(document.querySelector('.game-details-setup pre').textContent)"), expected);
    await click(".game-details-setup > a");
    await verifySelection(date, null);
  }

  mode = "fixture";
  const selected = "2026-12-15"; // Deliberately different from the clicked game's date.
  await navigate(`/games?date=${selected}&team=4851`);
  await scheduleReady();
  assert.equal(await evaluate("document.querySelectorAll('a.game-card').length"), 2);
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Filter games by team\"]').textContent"), "Fixture home");
  await evaluate("document.querySelector('[data-game-id=\"18328\"]').focus()");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await detailsReady(18328);
  assert.ok(await evaluate("document.querySelector('.game-details-setup').textContent.includes('Team statistics are unavailable')"));
  assert.ok(await evaluate("document.querySelector('.game-details-setup').textContent.includes('Final score unavailable')"));
  await click(".game-details-setup > a");
  await verifySelection(selected, "4851");
  await click('[data-game-id="18329"]');
  await detailsReady(18329);
  await evaluate("history.back()");
  await verifySelection(selected, "4851");

  // Direct links, refresh and Serbia's calendar date across a UTC day boundary.
  await navigate("/games/18329");
  await detailsReady(18329);
  assert.equal(await evaluate("document.querySelector('.game-details-setup > a').getAttribute('href')"), "/games?date=2026-12-17");
  await send("Page.reload");
  await detailsReady(18329);
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
  await click(".game-details-setup summary");
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));

  mode = "hold";
  await navigate("/games/18328");
  await until("document.querySelector('.game-details-setup')?.textContent.includes('Loading game')");
  for (let attempt = 0; !held && attempt < 200; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(held);
  await fulfill(held, fixture[0]);
  mode = "fixture";
  await detailsReady(18328);

  for (const state of ["error", "mismatched", "not-found", "upcoming", "postponed"]) {
    mode = state;
    await navigate("/games/18328?date=2026-12-15&team=4851");
    const message = state === "not-found" ? "Game not found" : state === "upcoming" ? "Statistics will be available after the game"
      : state === "postponed" ? "This game has been postponed" : "Couldn’t load the game";
    await until(`document.querySelector('.game-details-setup')?.textContent.includes(${JSON.stringify(message)})`);
    assert.equal(await evaluate("document.querySelector('.game-details-setup > a').getAttribute('href')"), "/games?date=2026-12-15&team=4851");
    if (["error", "mismatched"].includes(state)) {
      mode = "fixture";
      await click(".game-details-setup button");
      await detailsReady(18328);
    }
  }
  const requestsBeforeInvalid = requested.length;
  await navigate("/games/2147483648");
  await until("document.querySelector('.game-details-setup')?.textContent.includes('Invalid game ID')");
  assert.equal(requested.length, requestsBeforeInvalid);
  assert.ok(requested.includes(18328) && requested.includes(18329));
  assert.deepEqual(errors, []);
  console.log("Passed: two live game payloads, distinct cards, keyboard activation, date/team restoration, browser Back, direct links, refresh, mobile overflow, loading, retry, mismatched data, 404, upcoming, postponed, missing statistics and invalid IDs.");
} finally {
  await send("Fetch.disable").catch(() => {});
  ws.close();
  await fetch(`${browserUrl}/json/close/${tab.id}`).catch(() => {});
}
