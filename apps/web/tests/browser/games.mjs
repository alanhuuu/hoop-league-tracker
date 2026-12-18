// Start the app and Chrome with --remote-debugging-port=9333, then run:
// node tests/browser/games.mjs
// Add --env-file=../../.env.example to also compare the live API with PostgreSQL.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { addDays, finalScores, formatTipoff, parseGamesResponse, scheduleDate, weekStart } from "../../src/lib/games.ts";

const appUrl = process.env.GAMES_APP_URL ?? "http://127.0.0.1:3000";
const browserUrl = process.env.GAMES_BROWSER_URL ?? "http://127.0.0.1:9333";
const output = process.env.GAMES_OUTPUT ?? "/private/tmp/courtside-games/browser";
await mkdir(output, { recursive: true });
const tab = await (await fetch(`${browserUrl}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
let mode = "live";
let held;
const today = scheduleDate(new Date());
const week = weekStart(today);
const periodScore = (first, second, extra = [null, null]) => ({
  first_team_q1: first, first_team_q2: 0, first_team_q3: 0, first_team_q4: 0, first_team_overtime: extra[0],
  second_team_q1: second, second_team_q2: 0, second_team_q3: 0, second_team_q4: 0, second_team_overtime: extra[1],
});
const game = (contestId, dayOffset, patch = {}) => ({
  contestId, round: 7, time: `${addDays(week, dayOffset)}T17:30:00Z`, firstTeamId: 4851, secondTeamId: 4854,
  firstTeamName: "Borac", secondTeamName: "BKK Radnički", gameStatus: "completed", score: periodScore(61, 77), winnerId: 4854, ...patch,
});
const fixture = [
  game(1, 2),
  game(2, 2, { firstTeamId: 4849, firstTeamName: "Partizan", score: periodScore(90, 85, [12, 6]), winnerId: 4849 }),
  game(3, 3, { gameStatus: "unplayed", score: null, winnerId: null }),
  game(4, 3, { gameStatus: "unknown", score: null, winnerId: null, firstTeamName: null, firstTeamId: 999999 }),
  game(5, 5, { gameStatus: "postponed", score: null, winnerId: null }),
  game(6, 5, { gameStatus: "completed", score: { first_team_q1: 0 }, winnerId: null }),
  game(7, 7, { firstTeamName: "Outside week" }),
];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function fulfill(requestId, body, responseCode = 200) {
  return send("Fetch.fulfillRequest", { requestId, responseCode, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}
ws.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry?.reject(new Error(JSON.stringify(message.error))) : entry?.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
  if (message.method === "Fetch.requestPaused") {
    const { requestId } = message.params;
    if (mode === "hold") { held = requestId; return; }
    const action = mode === "live" ? send("Fetch.continueRequest", { requestId })
      : mode === "error" ? fulfill(requestId, { error: "Unavailable" }, 500)
      : mode === "malformed" ? fulfill(requestId, { games: fixture })
      : fulfill(requestId, mode === "empty" ? [] : fixture);
    action.catch((error) => errors.push(error.message));
  }
});
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(expression) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${expression}`);
}
async function click(selector) {
  const point = await evaluate(`(() => {const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
async function navigate() {
  await send("Page.navigate", { url: `${appUrl}/games` });
  await until("!!document.querySelector('.games-schedule')");
}
async function ready() { await until("document.querySelector('.schedule-list')?.getAttribute('aria-busy') === 'false'"); }
async function screenshot(name) {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  await writeFile(`${output}/${name}.png`, Buffer.from(shot.data, "base64"));
}
async function resize(width, height) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const report = {};
try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setTimezoneOverride", { timezoneId: "America/Los_Angeles" });
  await resize(1440, 900);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/games", requestStage: "Request" }] });
  const live = parseGamesResponse(await (await fetch(`${appUrl}/api/games`)).json());

  if (process.env.DATABASE_URL) {
    const require = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
    const { default: postgres } = await import(require.resolve("postgres"));
    const sql = postgres(process.env.DATABASE_URL, { max: 1 });
    try {
      const stored = await sql.begin("read only", async (tx) => tx`
        SELECT contest_id AS "contestId", round, time, first_team_id AS "firstTeamId", second_team_id AS "secondTeamId",
          first_team_name AS "firstTeamName", second_team_name AS "secondTeamName", game_status AS "gameStatus", score, winner_id AS "winnerId"
        FROM games WHERE league_id = 290 AND season = '2026-27' ORDER BY time, contest_id`);
      assert.deepEqual(live, parseGamesResponse(JSON.parse(JSON.stringify(stored))));
      report.databaseRowsVerified = stored.length;
    } finally { await sql.end(); }
  }

  await navigate();
  await ready();
  assert.equal(await evaluate("document.querySelector('[data-selected]')?.dataset.date"), today);
  for (const row of live) {
    if (await evaluate(`document.querySelector('[data-selected]')?.dataset.date.slice(0,7)`) !== row.time.slice(0, 7)) {
      // Select each week by the calendar; source fixtures are already chronological.
      while (await evaluate("document.querySelector('.calendar-month-name').textContent") !== new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "Europe/Belgrade" }).format(new Date(row.time))) {
        const current = await evaluate("document.querySelector('.calendar-month-name').textContent");
        const target = scheduleDate(row.time).slice(0, 7);
        const currentKey = new Date(`1 ${current} 12:00:00 GMT`).toISOString().slice(0, 7);
        await click(`[aria-label='${currentKey < target ? "Next" : "Previous"} month']`);
      }
    }
    const day = scheduleDate(row.time);
    await click(`.calendar-month-grid button[data-date='${day}']`);
    await until(`!!document.querySelector('[data-game-id="${row.contestId}"]')`);
    await until(`[...document.querySelectorAll('[data-game-id="${row.contestId}"] img')].every(img=>img.complete)`);
    const card = await evaluate(`(() => {const el=document.querySelector('[data-game-id="${row.contestId}"]');return {names:[...el.querySelectorAll('.game-team-name')].map(x=>x.textContent),scores:el.querySelector('.game-score')?.textContent,tipoff:el.querySelector('time')?.textContent,status:el.dataset.status,logos:[...el.querySelectorAll('img')].map(x=>({src:x.getAttribute('src'),ok:x.complete&&x.naturalWidth>0}))};})()`);
    assert.deepEqual(card.names, [row.firstTeamName?.trim() || "Team unavailable", row.secondTeamName?.trim() || "Team unavailable"]);
    assert.equal(card.status, row.gameStatus);
    const scores = finalScores(row);
    if (row.gameStatus === "completed") assert.equal(card.scores, scores ? `${scores[0]}–${scores[1]}` : "—–—");
    if (row.gameStatus === "unplayed") assert.equal(card.tipoff, formatTipoff(row.time));
    assert.deepEqual(card.logos.map((logo) => logo.src), [`/team-logos/${row.firstTeamId}.png`, `/team-logos/${row.secondTeamId}.png`]);
    assert.ok(card.logos.every((logo) => logo.ok));
  }
  report.liveCardsVerified = live.length;
  await click(".schedule-today");
  await screenshot("live-desktop");

  mode = "hold";
  await navigate();
  await until("document.querySelector('.schedule-list')?.getAttribute('aria-busy') === 'true'");
  assert.ok(await evaluate("document.querySelector('.schedule-state').textContent.includes('Loading games')"));
  for (let i = 0; !held && i < 100; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(held);
  mode = "fixture";
  await fulfill(held, fixture);
  await ready();
  await click(`.calendar-month-grid button[data-date='${addDays(week, 2)}']`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.calendar-month-grid button[data-selected]')).backgroundColor"), "rgb(69, 71, 74)");
  assert.equal(await evaluate("document.querySelectorAll('.game-card').length"), 6);
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"2\"] .game-score').textContent"), "102–91");
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"2\"] [data-winner]').textContent"), "102");
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"6\"] .game-score').textContent"), "—–—");
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"5\"] .game-status').textContent"), "Postponed");
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"4\"] .game-team-name').textContent"), "Team unavailable");
  await until("!!document.querySelector('[data-game-id=\"4\"] .game-team-logo svg')");
  await screenshot("fixture-desktop");

  await click("[aria-label='Filter games by team']");
  await until("!!document.querySelector('[role=option]')");
  assert.ok(await evaluate("(() => {const el=[...document.querySelectorAll('[role=option]')].find(x=>x.textContent.includes('Partizan')); el?.setAttribute('data-browser-choice','partizan');return !!el;})()"));
  await click("[data-browser-choice='partizan']");
  await until("document.querySelectorAll('.game-card').length === 1");
  assert.equal(await evaluate("document.querySelector('.game-card').dataset.gameId"), "2");
  assert.equal(await evaluate("document.querySelectorAll('.calendar-month-grid button[data-has-games]').length"), 1);
  await click("[aria-label='Next week']");
  await until("document.querySelector('.schedule-state')?.textContent.includes('for this team this week')");
  await evaluate("[...document.querySelectorAll('[role=button]')].find(x=>x.textContent==='View all teams').click()");
  await until("document.querySelectorAll('.game-card').length === 1");
  await click(".schedule-today");
  await click(`.calendar-month-grid button[data-date='${addDays(week, 2)}']`);

  await click("[aria-label='Next month']");
  await click(".calendar-month-grid button[data-outside]");
  await evaluate("document.querySelector('.calendar-month-grid button[data-selected]').focus()");
  const focusedDate = await evaluate("document.activeElement.dataset.date");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await until("document.activeElement?.dataset.date === document.querySelector('[data-selected]')?.dataset.date");
  assert.equal(await evaluate("document.activeElement.dataset.date"), addDays(focusedDate, 1));
  await click(".schedule-today");

  report.layouts = [];
  for (const [width, height] of [[1440, 900], [1024, 768], [913, 568], [768, 1024], [756, 469], [390, 844], [360, 640], [320, 640]]) {
    await resize(width, height);
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), `No page overflow at ${width}`);
    assert.ok(await evaluate("document.querySelector('.page-glass-content').scrollWidth <= document.querySelector('.page-glass-content').clientWidth+1"), `No panel overflow at ${width}`);
    const columns = await evaluate("getComputedStyle(document.querySelector('.schedule-card-grid')).gridTemplateColumns.split(' ').length");
    if (width < 768) {
      assert.equal(columns, 1);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.calendar-month-grid')).display"), "none");
      await click(".calendar-mobile-toggle");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.calendar-month-grid')).display"), "block");
      await click(".calendar-mobile-toggle");
      await click(`.calendar-week-grid button[data-date='${addDays(week, 2)}']`);
      assert.equal(await evaluate("document.querySelector('.calendar-week-grid button[data-selected]').dataset.date"), addDays(week, 2));
    }
    report.layouts.push({ width, height, columns });
    await evaluate("document.querySelector('.page-glass-content').scrollTop=0;document.querySelector('.schedule-list').scrollTop=0");
    await screenshot(`games-${width}x${height}`);
  }

  for (const state of ["error", "malformed", "empty"]) {
    mode = state;
    await navigate();
    await ready();
    const text = await evaluate("document.querySelector('.schedule-list').textContent");
    assert.ok(text.includes(state === "empty" ? "No games are available" : "Couldn’t load the schedule"));
    if (state !== "empty") {
      mode = "fixture";
      await evaluate("[...document.querySelectorAll('[role=button]')].find(x=>x.textContent==='Try again').click()");
      await ready();
      assert.equal(await evaluate("document.querySelectorAll('.game-card').length"), 6);
    }
  }
  assert.deepEqual(errors, []);
  report.states = ["loading", "error", "retry", "malformed", "empty", "filtered empty", "unknown", "postponed", "incomplete final", "missing logo"];
  await writeFile(`${output}/results.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  ws.close();
  await fetch(`${browserUrl}/json/close/${tab.id}`);
}
