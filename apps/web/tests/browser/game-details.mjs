// With the app and Chrome (--remote-debugging-port=9333) running:
// node tests/browser/game-details.mjs
import assert from "node:assert/strict";
import { scheduleDate } from "../../src/lib/games.ts";
import { writeFileSync, mkdirSync } from "node:fs";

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
const statistics = {
  firstTeam: { score: 89, first_quarter_points: 20, second_quarter_points: 20, third_quarter_points: 20, fourth_quarter_points: 20, overtime_points: 9,
    totals: { field_goal_percentage: 48, offensive_rebounds: 10, defensive_rebounds: 28, assists: 23, steals: 8, turnovers: 11 } },
  secondTeam: { score: 81, first_quarter_points: 20, second_quarter_points: 20, third_quarter_points: 20, fourth_quarter_points: 20, overtime_points: 1,
    totals: { field_goal_percentage: 43, offensive_rebounds: 12, defensive_rebounds: 20, assists: 18, steals: 6, turnovers: 14 } },
  playersByTeam: [
    { teamId: 4854, teamName: "FIXTURE AWAY 1", players: [{ playerId: 2, playerName: "Away player", minutes: 0, points: 0, totalRebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, fieldGoalsMade: 0, fieldGoalsAttempted: 0, efficiencyIndex: -4 }] },
    { teamId: 4851, teamName: "FIXTURE HOME", players: [{ playerId: 1, playerName: "Home player", minutes: 32, points: 24, totalRebounds: 8, assists: 5, steals: 2, blocks: 1, turnovers: 3, fieldGoalsMade: 9, fieldGoalsAttempted: 16, efficiencyIndex: 28 }] },
  ],
};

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
      ...(mode === "statistics" ? statistics : {}),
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
  await until(`document.querySelector('.game-details')?.dataset.contestId === '${contestId}'`);
}
async function overlayReady(contestId) {
  await detailsReady(contestId);
  await until("!!document.querySelector('.game-overlay[data-open]:not([data-starting-style])') && document.querySelector('.game-overlay').getAnimations().every(animation => animation.playState === 'finished')");
  assert.equal(await evaluate("document.querySelector('.game-overlay').getAttribute('role')"), "dialog");
  assert.equal(await evaluate("document.querySelector('.game-overlay').getAttribute('aria-modal')"), "true");
}
async function overlayClosed() { await until("!document.querySelector('.game-overlay')"); }
async function key(key, code, windowsVirtualKeyCode, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, modifiers,
    ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers });
}
async function verifyPlayers(players) {
  const actual = await evaluate(`Array.from(document.querySelectorAll('.game-box-score-table tbody tr'), row => ({
    id: Number(row.dataset.playerId), name: row.querySelector('th').textContent,
    stats: Array.from(row.querySelectorAll('td'), cell => cell.textContent)
  }))`);
  assert.deepEqual(actual, players.map((player) => ({ id: player.playerId, name: player.playerName,
    stats: [player.minutes, player.points, player.totalRebounds, player.assists, player.steals, player.blocks, player.turnovers,
      `${player.fieldGoalsMade}/${player.fieldGoalsAttempted}`, player.efficiencyIndex].map(String),
  })));
}
const screenshotDirectory = process.env.GAME_DETAILS_SCREENSHOTS;
async function screenshot(name) {
  if (!screenshotDirectory) return;
  mkdirSync(screenshotDirectory, { recursive: true });
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${screenshotDirectory}/${name}.png`, Buffer.from(shot.data, "base64"));
}
async function verifySelection(date, team) {
  await scheduleReady();
  assert.equal(await evaluate("document.querySelector('[data-selected]')?.dataset.date"), date);
  assert.equal(await evaluate("new URLSearchParams(location.search).get('team')"), team);
}

try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 850, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setTimezoneOverride", { timezoneId: "America/Los_Angeles" });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/games*", requestStage: "Request" }] });

  // Compare clicked cards with the real endpoint, rather than only mocked data.
  const schedule = await (await fetch(`${appUrl}/api/games`)).json();
  assert.ok(schedule.length >= 2, "At least two stored games are needed for live verification");
  for (const game of schedule.slice(0, 2)) {
    const date = scheduleDate(game.time);
    await navigate(`/games?date=${date}`);
    await scheduleReady();
    assert.equal(await evaluate(`document.querySelector('[data-game-id="${game.contestId}"]').getAttribute('aria-haspopup')`), "dialog");
    const scheduleUrl = await evaluate("location.href");
    await click(`[data-game-id="${game.contestId}"]`);
    await overlayReady(game.contestId);
    assert.equal(await evaluate("location.href"), scheduleUrl);
    const expected = await (await fetch(`${appUrl}/api/games/${game.contestId}`)).json();
    assert.equal(await evaluate("document.querySelector('.game-overview h2').textContent"), `${expected.firstTeamName} versus ${expected.secondTeamName}`);
    if (expected.gameStatus === "completed") {
      const first = expected.firstTeam?.totals, second = expected.secondTeam?.totals;
      for (const [key, firstValue, secondValue] of [
        ["field_goal_percentage", first?.field_goal_percentage, second?.field_goal_percentage],
        ["rebounds", first ? first.offensive_rebounds + first.defensive_rebounds : null, second ? second.offensive_rebounds + second.defensive_rebounds : null],
        ["assists", first?.assists, second?.assists], ["steals", first?.steals, second?.steals], ["turnovers", first?.turnovers, second?.turnovers],
      ]) {
        const format = (value) => value == null ? "—" : `${value}${key.endsWith("percentage") ? "%" : ""}`;
        assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-stat="${key}"] .game-comparison-values > span'), el => el.textContent).filter((_, i) => i !== 1)`), [format(firstValue), format(secondValue)]);
      }
      const players = expected.playersByTeam.flatMap((group) => group.players);
      const buttons = await evaluate("document.querySelectorAll('.game-roster-selector button').length");
      const seen = [];
      for (let index = 0; index < buttons; index++) {
        await click(`.game-roster-option:nth-child(${index + 1}) button`);
        const ids = await evaluate("Array.from(document.querySelectorAll('.game-box-score-table tbody tr'), row => Number(row.dataset.playerId))");
        seen.push(...ids);
        await verifyPlayers(ids.map((id) => players.find((player) => player.playerId === id)));
      }
      assert.deepEqual(seen.sort((a, b) => a - b), players.map((player) => player.playerId).sort((a, b) => a - b));
      if (game.contestId === schedule[0].contestId) await screenshot("live-desktop");
    }
    await click(".game-overlay-close");
    await overlayClosed();
    await verifySelection(date, null);
  }

  mode = "fixture";
  const selected = "2026-12-15"; // Deliberately different from the clicked game's date.
  await navigate(`/games?date=${selected}&team=4851`);
  await scheduleReady();
  assert.equal(await evaluate("document.querySelectorAll('button.game-card').length"), 2);
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Filter games by team\"]').textContent"), "Fixture home");
  await evaluate("document.querySelector('[data-game-id=\"18328\"]').focus()");
  const scheduleSnapshot = await evaluate(`(() => {
    window.scheduleBeforeOverlay = document.querySelector('.games-schedule');
    return { url: location.href, history: history.length,
      list: document.querySelector('.schedule-list').scrollTop, page: document.querySelector('.page-glass-content').scrollTop };
  })()`);
  await key("Enter", "Enter", 13);
  await overlayReady(18328);
  assert.equal(await evaluate("document.activeElement === document.querySelector('.game-overlay-close')"), true);
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"18328\"]').getAttribute('aria-expanded')"), "true");
  // Keyboard focus stays in the modal even when tabbing past its first control.
  await key("Tab", "Tab", 9, 8);
  await until("document.querySelector('.game-overlay')?.contains(document.activeElement)");
  await key("Tab", "Tab", 9);
  await until("document.querySelector('.game-overlay')?.contains(document.activeElement)");
  assert.ok(await evaluate("document.querySelector('.game-details').textContent.includes('Team statistics are unavailable')"));
  assert.ok(await evaluate("document.querySelector('.game-details').textContent.includes('Final score unavailable')"));
  await key("Escape", "Escape", 27);
  await overlayClosed();
  assert.equal(await evaluate("document.activeElement?.dataset.gameId"), "18328");
  assert.equal(await evaluate("document.querySelector('[data-game-id=\"18328\"]').getAttribute('aria-expanded')"), "false");
  assert.equal(await evaluate("window.scheduleBeforeOverlay === document.querySelector('.games-schedule')"), true);
  assert.deepEqual(await evaluate(`({ url: location.href, history: history.length,
    list: document.querySelector('.schedule-list').scrollTop, page: document.querySelector('.page-glass-content').scrollTop })`), scheduleSnapshot);
  await verifySelection(selected, "4851");
  await click('[data-game-id="18329"]');
  await overlayReady(18329);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, x: 2, y: 2 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x: 2, y: 2 });
  await overlayClosed();
  assert.equal(await evaluate("document.activeElement?.dataset.gameId"), "18329");
  await verifySelection(selected, "4851");

  // The complete statistics view fits the overlay at desktop and mobile sizes.
  mode = "statistics";
  await navigate(`/games?date=${selected}&team=4851`);
  await scheduleReady();
  for (const [width, height] of [[1200, 850], [756, 469], [390, 844], [320, 640]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
    await evaluate("document.querySelector('[data-game-id=\"18328\"]').scrollIntoView({block:'nearest'})");
    const scrollBefore = await evaluate("[document.querySelector('.schedule-list').scrollTop, document.querySelector('.page-glass-content').scrollTop]");
    await click('[data-game-id="18328"]');
    await overlayReady(18328);
    await verifyPlayers(statistics.playersByTeam[1].players);
    assert.ok(await evaluate(`(() => {const r = document.querySelector('.game-overlay').getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth;
    })()`), `Overlay stays inside ${width}x${height}`);
    assert.ok(await evaluate("document.querySelector('.game-overlay-body').scrollWidth <= document.querySelector('.game-overlay-body').clientWidth + 1"));
    await evaluate("document.querySelector('.game-overlay-body').scrollTop = 10000");
    assert.ok(await evaluate("(() => {const r = document.querySelector('.game-overlay-close').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight})()"));
    await screenshot(`overlay-${width}x${height}`);
    if (width <= 390) {
      const scroll = await evaluate("(() => {const el = document.querySelector('.game-overlay-body'); return {top:el.scrollTop, client:el.clientHeight, height:el.scrollHeight}})()");
      assert.equal(scroll.top, scroll.height - scroll.client, "All content is reachable inside the overlay");
      if (height <= 640) assert.ok(scroll.top > 0, "Small screens scroll inside the overlay");
      assert.ok(await evaluate("document.querySelector('.game-box-score-region').scrollWidth > document.querySelector('.game-box-score-region').clientWidth"));
    }
    await click(".game-overlay-close");
    await overlayClosed();
    assert.deepEqual(await evaluate("[document.querySelector('.schedule-list').scrollTop, document.querySelector('.page-glass-content').scrollTop]"), scrollBefore);
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await click('[data-game-id="18328"]');
  await overlayReady(18328);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.game-overlay')).transitionDuration"), "0s");
  await key("Escape", "Escape", 27);
  await overlayClosed();
  await send("Emulation.setEmulatedMedia", { features: [] });

  // The first request shows a complete skeleton; cached reopening shows the finished card immediately.
  mode = "hold";
  held = undefined;
  await navigate(`/games?date=${selected}&team=4851`);
  await scheduleReady();
  await click('[data-game-id="18328"]');
  await until("document.querySelector('.game-details')?.getAttribute('aria-busy') === 'true'");
  assert.ok(await evaluate("!!document.querySelector('.game-overview-skeleton')"));
  assert.ok(await evaluate("!!document.querySelector('.game-periods-skeleton')"));
  assert.ok(await evaluate("!!document.querySelector('.game-details-pending')"));
  assert.equal(await evaluate("document.querySelector('.game-details-loading').getAttribute('role')"), "status");
  assert.equal(await evaluate("document.querySelector('.game-details').textContent.includes('Final score unavailable')"), false);
  assert.ok(await evaluate("document.querySelector('.game-overlay-body').scrollWidth <= document.querySelector('.game-overlay-body').clientWidth + 1"));
  const loadingBounds = await evaluate("(() => {const r = document.querySelector('.game-overlay').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}})()");
  await screenshot("overlay-loading");
  for (let attempt = 0; !held && attempt < 200; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(held);
  await fulfill(held, { ...fixture[0], ...statistics });
  await overlayReady(18328);
  assert.equal(await evaluate("document.querySelector('.game-details-loading')"), null);
  assert.deepEqual(await evaluate("(() => {const r = document.querySelector('.game-overlay').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}})()"), loadingBounds);
  await verifyPlayers(statistics.playersByTeam[1].players);
  await click(".game-overlay-close");
  await overlayClosed();
  const requestsBeforeReopen = requested.length;
  await click('[data-game-id="18328"]');
  await overlayReady(18328);
  assert.equal(await evaluate("document.querySelector('.game-details').getAttribute('aria-busy')"), "false");
  assert.equal(await evaluate("document.querySelector('.game-details-pending')"), null);
  await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  assert.equal(requested.length, requestsBeforeReopen, "Recently opened game details are reused");
  await verifyPlayers(statistics.playersByTeam[1].players);
  await key("Escape", "Escape", 27);
  await overlayClosed();
  mode = "fixture";

  // Direct links, refresh and Serbia's calendar date across a UTC day boundary.
  await navigate("/games/18329");
  await detailsReady(18329);
  assert.equal(await evaluate("document.querySelector('.game-details-close').getAttribute('href')"), "/games?date=2026-12-17");
  await send("Page.reload");
  await detailsReady(18329);
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));

  mode = "statistics";
  await navigate("/games/18328");
  await detailsReady(18328);
  assert.equal(await evaluate("document.querySelector('.game-overview-score').textContent"), "89–81");
  assert.ok(await evaluate("document.querySelector('.game-periods thead').textContent.includes('OT')"));
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.game-roster-selector button'), button => button.textContent)"), ["Fixture home", "Fixture away 1"]);
  await verifyPlayers(statistics.playersByTeam[1].players);
  assert.ok(await evaluate("document.querySelector('.game-comparison').getBoundingClientRect().bottom < document.querySelector('.game-box-score').getBoundingClientRect().top"));
  await screenshot("fixture-mobile-overview");
  // Keyboard activation switches the single table, including zeroes and signed efficiency.
  await evaluate("document.querySelector('.game-roster-option:nth-child(2) button').focus()");
  assert.equal(await evaluate("document.activeElement === document.querySelector('.game-roster-option:nth-child(2) button')"), true);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", unmodifiedText: "\r", windowsVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await until("document.querySelector('.game-roster-option:nth-child(2) button')?.getAttribute('aria-pressed') === 'true'");
  await verifyPlayers(statistics.playersByTeam[0].players);
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.game-box-score-region').scrollWidth > document.querySelector('.game-box-score-region').clientWidth"));
  await evaluate("document.querySelector('.game-box-score-region').scrollLeft = document.querySelector('.game-box-score-region').scrollWidth");
  assert.ok(await evaluate("document.querySelector('[data-player-stat=efficiencyIndex]').getBoundingClientRect().right <= document.querySelector('.game-box-score-region').getBoundingClientRect().right + 1"));
  await screenshot("fixture-mobile");
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 850, deviceScaleFactor: 1, mobile: false });
  assert.ok(await evaluate("document.querySelector('.game-comparison').getBoundingClientRect().right < document.querySelector('.game-box-score').getBoundingClientRect().left"));
  await screenshot("fixture-desktop");

  mode = "hold";
  held = undefined;
  await navigate("/games/18328");
  await until("document.querySelector('.game-details')?.textContent.includes('Loading game')");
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
    await until(`document.querySelector('.game-details')?.textContent.includes(${JSON.stringify(message)})`);
    assert.equal(await evaluate("document.querySelector('.game-details-close').getAttribute('href')"), "/games?date=2026-12-15&team=4851");
    if (["error", "mismatched"].includes(state)) {
      mode = "fixture";
      await click(".game-details-retry");
      await detailsReady(18328);
    }
  }
  const requestsBeforeInvalid = requested.length;
  await navigate("/games/2147483648");
  await until("document.querySelector('.game-details')?.textContent.includes('Invalid game ID')");
  assert.equal(requested.length, requestsBeforeInvalid);
  assert.ok(requested.includes(18328) && requested.includes(18329));
  assert.deepEqual(errors, []);
  console.log("Passed: complete first-load skeleton with a stable card size, cached reopening without a loading state; game overlays preserve the schedule, URL, history, filters, scroll and focus; keyboard opening, focus containment, Escape, close button, outside-click dismissal and desktop/mobile layout; live team/player statistics, direct links, loading/retry, 404, upcoming/postponed, missing statistics and invalid IDs.");
} catch (error) {
  console.error(await evaluate(`({ activeElement: document.activeElement?.outerHTML.slice(0, 500),
    overlay: document.querySelector('.game-overlay')?.outerHTML.slice(0, 500), errors: ${JSON.stringify(errors)} })`).catch(() => null));
  throw error;
} finally {
  await send("Fetch.disable").catch(() => {});
  ws.close();
  await fetch(`${browserUrl}/json/close/${tab.id}`).catch(() => {});
}
