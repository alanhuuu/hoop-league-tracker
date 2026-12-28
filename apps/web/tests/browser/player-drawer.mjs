// Start the web app and Chrome with --remote-debugging-port=9333, then run:
// DRAWER_APP_URL=http://127.0.0.1:3000 node tests/browser/player-drawer.mjs
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { gameStats, formatGameDate, formatGameStat, sortPlayerGames } from "../../src/lib/player-games.ts";
import { dscoreGameFixture, dscorePlayerRows } from "../dscore-game-fixture.mjs";

const fixtureGames = dscoreGameFixture();

const appUrl = process.env.DRAWER_APP_URL ?? "http://127.0.0.1:3000";
const browserUrl = process.env.DRAWER_BROWSER_URL ?? "http://127.0.0.1:9333";
const output = process.env.DRAWER_OUTPUT ?? "/private/tmp/courtside-player-card/browser";
await mkdir(output, { recursive: true });
const tabs = await (await fetch(`${browserUrl}/json/list`)).json();
const ws = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
let requests = 0;
let detailRequests = 0;
let fixtureMode = false;
let touchMode = false;
let detailMode = "ready";
let heldDetail;
const fixture = Array.from({ length: 90 }, (_, i) => ({
  playerId: i + 1,
  playerName: i === 89 ? "Đorđe Very Long Name ".repeat(5).trim() : i === 9 ? `Player 10 ${"Long surname ".repeat(7).trim()}` : `Player ${String(i + 1).padStart(2, "0")}`,
  teamName: i % 2 ? "Team B" : "Team A",
  gamesPlayed: i === 89 ? 0 : 6,
  averages: i === 89 ? null : {
    points: i, minutes: 20, total_rebounds: 5, assists: 2, steals: 0, blocks: 0, turnovers: 1,
    field_goal_percentage: 46.7, three_point_percentage: 30, free_throw_percentage: 80, efficiency_index: -2.5,
    field_goals_made: 3.3, field_goals_attempted: 7.1, two_pointers_made: 2.8, two_pointers_attempted: 5.2,
    two_point_percentage: 53.8, three_pointers_made: 0.5, three_pointers_attempted: 1.9,
    free_throws_made: 1.2, free_throws_attempted: 1.5, offensive_rebounds: 2, defensive_rebounds: 3,
    blocks_received: 0.2, fouls_committed: 2.1, fouls_drawn: 3.3,
  },
}));
fixture[89].teamName = "";

function seasonFixture(playerId) {
  const player = fixture.find((player) => player.playerId === playerId);
  return { ...player, totals: playerId === 90 ? null : {
    points: (playerId - 1) * 6, minutes: 120, total_rebounds: 30, assists: 12, steals: 0, blocks: 0, turnovers: 6,
    field_goal_percentage: 46.7, three_point_percentage: 25, free_throw_percentage: 77.8, efficiency_index: -15,
    field_goals_made: 20, field_goals_attempted: 43, two_pointers_made: 17, two_pointers_attempted: 31,
    two_point_percentage: 54.8, three_pointers_made: 3, three_pointers_attempted: 12,
    free_throws_made: 7, free_throws_attempted: 9, offensive_rebounds: 12, defensive_rebounds: 18,
    blocks_received: 1, fouls_committed: 13, fouls_drawn: 20,
  }, games: playerId === 90 ? [] : fixtureGames.map((game, index) => ({
    ...game,
    ...(index === 5 ? Object.fromEntries(gameStats.map(({ key }) => [key, key === "efficiencyIndex" ? -2 : 0])) : {}),
    matchup: `Player ${playerId} · ${game.matchup}`,
    time: index === 5 ? null : `2026-11-${String(index + 1).padStart(2, "0")}T18:00:00Z`,
    result: index === 5 ? null : { outcome: index % 2 ? "L" : "W", firstScore: 86, secondScore: 79 },
  })) };
}

function fulfill(requestId, body, responseCode = 200) {
  return send("Fetch.fulfillRequest", { requestId, responseCode, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const callId = ++id;
    pending.set(callId, { resolve, reject });
    ws.send(JSON.stringify({ id: callId, method, params }));
  });
}
ws.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry.reject(new Error(JSON.stringify(message.error))) : entry.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
  if (message.method === "Fetch.requestPaused") {
    const { requestId, request } = message.params;
    const isLeaderboard = new URL(request.url).pathname === "/api/leaderboard";
    if (isLeaderboard) requests++; else detailRequests++;
    let action;
    if (!fixtureMode) action = send("Fetch.continueRequest", { requestId });
    else if (isLeaderboard) action = fulfill(requestId, fixture);
    else {
      const playerId = Number(new URL(request.url).pathname.split("/").pop());
      const details = seasonFixture(playerId);
      if (detailMode === "hold") { heldDetail = { requestId, details }; return; }
      action = detailMode === "error" ? fulfill(requestId, { error: "Failed" }, 500)
        : detailMode === "notfound" ? fulfill(requestId, { error: "Missing" }, 404)
        : detailMode === "malformed" ? fulfill(requestId, { ...details, averages: { points: "invalid" } })
        : detailMode === "malformed-history" ? fulfill(requestId, { ...details, games: [{ ...details.games[0], minutes: "invalid" }] })
        : detailMode === "wrongplayer" ? fulfill(requestId, { ...details, playerId: playerId + 1 })
        : detailMode === "no-totals" ? fulfill(requestId, { ...details, totals: null })
        : fulfill(requestId, details);
    }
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
async function key(key, code, keyCode, shift = false) {
  const params = { key, code, windowsVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...params, ...(key === "Enter" ? { text: "\r" } : key === " " ? { text: " " } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
}
async function click(selector) {
  const point = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)}), rect = element.getBoundingClientRect();
    let left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right), top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
    }
    if (right <= left || bottom <= top) throw new Error('Click target is outside its scroll container');
    return {x: (left + right) / 2, y: (top + bottom) / 2};
  })()`);
  if (touchMode) {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...point, id: 1 }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
}
async function search(value) {
  await evaluate(`(() => { const input = document.querySelector('#player-search'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', {bubbles: true})); })()`);
}
const isOpen = `!!document.querySelector('[role="dialog"]')`;
const motionSettled = `(() => { const popup = document.querySelector('.player-drawer'); return popup && !popup.hasAttribute('data-starting-style') && popup.getAnimations().every(animation => animation.playState !== 'running'); })()`;
async function closed() {
  await until(`!(${isOpen})`);
  await until(`document.activeElement === window.drawerOpener`);
  assert.equal(await evaluate(`document.querySelectorAll('tr[data-selected]').length`), 0);
}
async function rememberOpener(selector) {
  await evaluate(`void (window.drawerOpener = document.querySelector(${JSON.stringify(selector)}).closest('tr').querySelector('.leaderboard-player-button'))`);
}
async function open(selector = "tbody tr:first-child .leaderboard-player-button", waitForStats = true, keyboard = false) {
  await rememberOpener(selector);
  if (keyboard) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await key("Enter", "Enter", 13);
  } else await click(selector);
  await until(isOpen);
  await until(`document.activeElement === document.querySelector('.player-drawer-close')`);
  await until(motionSettled);
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]').getAttribute('aria-modal')`), "true");
  assert.equal(await evaluate(`document.querySelectorAll('tr[data-selected]').length`), 1);
  assert.equal(await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.leaderboard-table-region tbody tr')], index = rows.findIndex(row => row.hasAttribute('data-selected'));
    return document.querySelector('[aria-label="Previous player"]').getAttribute('aria-disabled') === String(index === 0) && document.querySelector('[aria-label="Next player"]').getAttribute('aria-disabled') === String(index === rows.length - 1);
  })()`), true, "Navigation boundaries follow the visible leaderboard");
  if (waitForStats) await until(`document.querySelector('.player-drawer-body').getAttribute('aria-busy') === 'false' && !!document.querySelector('.player-drawer-featured')`);
}

async function switchMode(mode) {
  await evaluate(`document.querySelector('.player-drawer-body').scrollTop = 0`);
  await click(`.player-drawer-mode button:nth-child(${mode === "averages" ? 1 : 2})`);
  await until(`document.querySelector('.player-drawer-mode button:nth-child(${mode === "averages" ? 1 : 2})').getAttribute('aria-pressed') === 'true'`);
  await until(`document.querySelector('.player-drawer-body > .sr-only[role="status"]').textContent === ${JSON.stringify(mode === "averages" ? "Season averages" : "Season totals")}`);
  await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await until(`document.querySelector('.player-drawer-mode-content').getAnimations({subtree: true}).every(animation => animation.playState !== 'running')`);
  const indicator = await evaluate(`(() => {
    const content = document.querySelector('.player-drawer-mode-content'), style = getComputedStyle(content, '::before');
    const active = document.querySelector('.player-drawer-mode button[aria-pressed="true"]').getBoundingClientRect();
    const left = content.getBoundingClientRect().left + parseFloat(style.left) + new DOMMatrix(style.transform).m41;
    return {left, buttonLeft: active.left, width: parseFloat(style.width), buttonWidth: active.width};
  })()`);
  assert.ok(Math.abs(indicator.left - indicator.buttonLeft) < 1 && Math.abs(indicator.width - indicator.buttonWidth) < 1, `Sliding indicator aligns with the selected option: ${JSON.stringify(indicator)}`);
}

async function assertSeason(details, mode) {
  await until(`document.querySelector('.player-drawer-body').getAttribute('aria-busy') === 'false'`);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-title').textContent`), details.playerName);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-team').textContent`), details.teamName || "Team unavailable");
  assert.match(await evaluate(`document.querySelector('.player-drawer-description').textContent`), new RegExp(`${details.gamesPlayed} games? played`));
  assert.equal(await evaluate(`document.querySelector('.player-drawer-avatar').textContent`), Array.from(details.playerName.trim())[0].toLocaleUpperCase("sr-Latn"));
  const displayed = await evaluate(`[...document.querySelectorAll('.player-drawer [data-stat]')].map(el => ({key: el.dataset.stat, text: el.textContent}))`);
  assert.equal(displayed.length, 26, "All 25 statistics, including the repeated rebound summary");
  assert.equal(new Set(displayed.map(({ key }) => key)).size, 25);
  for (const { key, text } of displayed) {
    const value = details[mode]?.[key];
    const percentage = key.endsWith("_percentage");
    const decimal = mode === "averages" || percentage;
    const expected = value == null ? "—" : new Intl.NumberFormat("en", { minimumFractionDigits: decimal ? 1 : 0, maximumFractionDigits: decimal ? 1 : 0 }).format(value) + (percentage ? "%" : "");
    assert.equal(text, expected, `${mode}.${key} matches the player API response`);
  }
}

async function showGameLog() {
  await click('.player-drawer-tabs [role="tab"]:last-child');
  await until(`document.querySelector('.player-drawer-tabs [aria-selected="true"]').textContent === 'Game log'`);
}

async function assertGames(details) {
  const displayed = await evaluate(`[...document.querySelectorAll('.player-game-table tbody tr')].map(row => ({ id: Number(row.dataset.gameId), matchup: row.querySelector('.player-game-matchup').textContent, date: row.cells[0].textContent, stats: [...row.querySelectorAll('[data-game-stat]')].map(cell => ({ key: cell.dataset.gameStat, text: cell.textContent })) }))`);
  const sorted = sortPlayerGames(details.games, "time", "desc");
  assert.equal(displayed.length, sorted.length);
  for (let index = 0; index < sorted.length; index++) {
    const actual = displayed[index], expected = sorted[index];
    assert.equal(actual.id, expected.contestId);
    assert.equal(actual.matchup, expected.matchup);
    assert.equal(actual.date, formatGameDate(expected.time));
    assert.equal(actual.stats.length, 25);
    for (const { key, text } of actual.stats) assert.equal(text, formatGameStat(expected[key], key), `game ${actual.id}.${key}`);
  }
}
const results = [];
try {
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Network.enable")]);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/leaderboard", requestStage: "Request" }, { urlPattern: "*/api/players/*", requestStage: "Request" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${appUrl}/players` });
  await until(`document.querySelectorAll('.leaderboard-player-button').length > 0`);
  await evaluate(`document.querySelector('thead th:last-child button').focus()`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement === document.querySelector('tbody .leaderboard-player-button')`);
  const livePlayers = await (await fetch(`${appUrl}/api/leaderboard`)).json();
  const liveIds = [...new Set([63, 15, livePlayers[0].playerId, livePlayers.find((player) => player.gamesPlayed === 0)?.playerId].filter(Boolean))];
  for (const playerId of liveIds) {
    const details = await (await fetch(`${appUrl}/api/players/${playerId}`)).json();
    await search(details.playerName);
    await until(`[...document.querySelectorAll('tbody .leaderboard-player-button')].some(el => el.textContent.trim() === ${JSON.stringify(details.playerName)})`);
    const index = await evaluate(`[...document.querySelectorAll('tbody .leaderboard-player-button')].findIndex(el => el.textContent.trim() === ${JSON.stringify(details.playerName)})`);
    assert.ok(index >= 0);
    await open(`tbody tr:nth-child(${index + 1}) .leaderboard-player-button`);
    const requestsBeforeSwitch = detailRequests;
    await assertSeason(details, "averages");
    await switchMode("totals");
    await assertSeason(details, "totals");
    assert.equal(detailRequests, requestsBeforeSwitch, "Switching uses the loaded season snapshot");
    await showGameLog();
    if (details.games.length) {
      await assertGames(details);
      if (playerId === 63) {
        for (const game of details.games) {
          if (game.contestId !== 18328) continue;
          const source = dscorePlayerRows().find((row) => row.playerId === playerId);
          assert.ok(source, "Player exists in saved DScore roster");
          for (const { key } of gameStats) assert.equal(game[key], source[key], `DScore source comparison: ${game.contestId}.${key}`);
        }
        await writeFile(`${output}/game-log-real-dscore-desktop.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
    } else assert.match(await evaluate(`document.querySelector('.player-drawer-empty').textContent`), /No game history/);
    assert.equal(detailRequests, requestsBeforeSwitch, "Opening Game log does not fetch again");
    await key("Escape", "Escape", 27);
    await closed();
    results.push({ livePlayerId: playerId, livePlayer: details.playerName, comparedStatistics: 25, modes: ["averages", "totals"] });
  }

  fixtureMode = true;
  await send("Page.reload");
  await until(`document.querySelectorAll('tbody tr').length === 90`);
  await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  const requestsBefore = requests;
  // Check both transition directions while the player content stays mounted.
  await rememberOpener("tbody tr:first-child .leaderboard-player-button");
  await click("tbody tr:first-child .leaderboard-player-button");
  await until(`document.querySelector('.player-drawer')?.getAnimations().some(animation => animation.transitionProperty === 'transform')`);
  const entrance = await evaluate(`(() => { const popup = document.querySelector('.player-drawer'), animation = popup.getAnimations().find(animation => animation.transitionProperty === 'transform'); const frames = animation.effect.getKeyframes(); return {duration: animation.effect.getTiming().duration, from: frames[0].transform, to: frames[frames.length - 1].transform, opacity: getComputedStyle(popup).opacity, blur: getComputedStyle(popup.querySelector('.liqui-glass__backdrop')).backdropFilter, fading: popup.getAnimations().some(animation => animation.transitionProperty === 'opacity')}; })()`);
  assert.equal(entrance.duration, 320);
  assert.notEqual(entrance.from, entrance.to);
  assert.equal(entrance.opacity, "1", "Opening must not isolate glass blur behind a transparent ancestor");
  assert.match(entrance.blur, /blur\(/);
  assert.equal(entrance.fading, false, "Only the backdrop fades; the glass card slides at full opacity");
  await until(motionSettled);
  await until(`!!document.querySelector('.player-drawer-featured')`);
  const exitingName = await evaluate(`document.querySelector('.player-drawer-title').textContent`);
  await key("Escape", "Escape", 27);
  await until(`!!document.querySelector('.player-drawer[data-ending-style]')`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.player-drawer')).opacity`), "1", "Closing must keep the glass blur active too");
  assert.equal(await evaluate(`document.querySelector('.player-drawer-title').textContent`), exitingName, "Exit keeps player content visible");
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer [data-stat]').length`), 26);
  assert.equal(await evaluate(`document.querySelector('.player-drawer').getAnimations().some(animation => animation.transitionProperty === 'transform')`), true);
  await closed();

  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open();
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.player-drawer')).transitionDuration`), "0s");
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.player-drawer-backdrop')).transitionDuration`), "0s");
  await switchMode("totals");
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.player-drawer-mode-content'), '::before').transitionDuration`), "0s");
  await switchMode("averages");
  await key("Escape", "Escape", 27);
  await closed();
  await send("Emulation.setEmulatedMedia", { features: [] });
  // Combine search, team selection and a non-default sort before opening.
  await search("Player");
  await until(`document.querySelectorAll('tbody tr').length === 89`);
  await click("#player-team");
  await until(`!!document.querySelector('[role="option"]')`);
  await evaluate(`[...document.querySelectorAll('[role="option"]')].find(el => el.textContent === 'Team A').click()`);
  await until(`document.querySelectorAll('tbody tr').length === 45`);
  await click("thead th:nth-child(3) button");
  await until(`document.querySelector('th[aria-sort]').textContent.trim() === 'GP'`);
  await evaluate(`document.querySelector('.leaderboard-table-region').scrollTop = 400; document.querySelector('.leaderboard-table-region').scrollLeft = 200`);
  assert.equal(await evaluate(`(() => { const region = document.querySelector('.leaderboard-table-region'); return region.scrollTop > 0 && region.scrollLeft > 0; })()`), true);
  await evaluate(`window.visibleRow = [...document.querySelectorAll('tbody tr')].find(row => { const r = row.getBoundingClientRect(); const region = document.querySelector('.leaderboard-table-region').getBoundingClientRect(); return r.top > region.top + 50 && r.bottom < region.bottom; }); window.visibleRow.dataset.testRow = 'true'`);
  const snapshot = `JSON.stringify({ search: document.querySelector('#player-search').value, team: document.querySelector('#player-team').textContent, sort: document.querySelector('th[aria-sort]').outerHTML, rows: [...document.querySelectorAll('tbody th')].map(el => el.textContent), x: document.querySelector('.leaderboard-table-region').scrollLeft, y: document.querySelector('.leaderboard-table-region').scrollTop })`;
  const before = await evaluate(snapshot);
  await open('tr[data-test-row] td:nth-child(4)');
  assert.equal(await evaluate(`window.drawerOpener.getAttribute('aria-expanded')`), "true");
  const visibleOrder = await evaluate(`[...document.querySelectorAll('.leaderboard-table-region tbody .leaderboard-player-button')].map(button => button.textContent.trim())`);
  const openerName = await evaluate(`window.drawerOpener.textContent.trim()`);
  const openerIndex = visibleOrder.indexOf(openerName);
  await switchMode("totals");
  await evaluate(`void (window.currentDialog = document.querySelector('[role="dialog"]')); void (window.nextControl = document.querySelector('[aria-label="Next player"]'))`);
  await evaluate(`document.querySelector('.player-drawer-body').scrollTop = 200`);
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-title').textContent === ${JSON.stringify(visibleOrder[openerIndex + 1])} && !!document.querySelector('.player-drawer-featured')`);
  await assertSeason(seasonFixture(fixture.find(player => player.playerName === visibleOrder[openerIndex + 1]).playerId), "totals");
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]') === window.currentDialog && document.activeElement === window.nextControl`), true, "Navigation keeps the same dialog and focused control");
  assert.equal(await evaluate(`document.querySelector('.player-drawer-body').scrollTop`), 0);
  assert.equal(await evaluate(`document.querySelector('.player-drawer').getAnimations().some(animation => animation.transitionProperty === 'transform')`), false, "Changing player does not replay the drawer entrance");
  assert.equal(await evaluate(snapshot), before);
  await click('[aria-label="Previous player"]');
  await until(`document.querySelector('.player-drawer-title').textContent === ${JSON.stringify(openerName)} && !!document.querySelector('.player-drawer-featured')`);
  await assertSeason(seasonFixture(fixture.find(player => player.playerName === openerName).playerId), "totals");
  assert.equal(await evaluate(snapshot), before);
  await switchMode("averages");
  await evaluate(`document.querySelector('.player-drawer-close').focus()`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.getAttribute('role') === 'tab' && document.activeElement.textContent === 'Overview'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.className === 'player-drawer-body'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.matches('.player-drawer-name .player-star')`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.getAttribute('aria-label') === 'Previous player'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.getAttribute('aria-label') === 'Next player'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.textContent === 'Per game'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.textContent === 'Totals'`);
  const detailsBeforeToggle = detailRequests;
  await key("Enter", "Enter", 13);
  await until(`document.querySelector('.player-drawer-body > .sr-only[role="status"]').textContent === 'Season totals'`);
  assert.equal(detailRequests, detailsBeforeToggle);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.className === 'player-drawer-close'`);
  await key("Tab", "Tab", 9, true);
  await until(`document.activeElement.textContent === 'Totals'`);
  await key("Escape", "Escape", 27);
  await closed();
  assert.equal(await evaluate(snapshot), before, "Dismissal preserves all table state and both scroll axes");
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), "2px");
  // Enter and Space activate the native player button after focus restoration.
  for (const [name, code, keyCode] of [["Enter", "Enter", 13], [" ", "Space", 32]]) {
    await key(name, code, keyCode);
    await until(isOpen);
    await until(`document.activeElement.className === 'player-drawer-close'`);
    await until(motionSettled);
    await click(".player-drawer-close");
    await closed();
    assert.equal(await evaluate(snapshot), before);
  }
  await click(".leaderboard-action:not([aria-pressed])");
  await until(`document.querySelectorAll('tbody tr').length === 90`);

  for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [768, 1024], [390, 844], [360, 800], [360, 480]]) {
    touchMode = width < 768;
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: touchMode });
    await evaluate(`document.querySelector('.leaderboard-table-region').scrollTop = 0`);
    await open();
    await assertSeason(seasonFixture(1), "averages");
    const controlGeometry = `['[aria-label="Previous player"]', '[aria-label="Next player"]', '.player-drawer-mode', '.player-drawer-close'].map(selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })`;
    const shortNamePositions = await evaluate(controlGeometry);
    await evaluate(`for (let step = 0; step < 9; step++) document.querySelector('[aria-label="Next player"]').click()`);
    await until(`document.querySelector('.player-drawer-title').textContent === ${JSON.stringify(fixture[9].playerName)} && !!document.querySelector('.player-drawer-featured')`);
    await assertSeason(seasonFixture(10), "averages");
    const longNamePositions = await evaluate(controlGeometry);
    shortNamePositions.forEach((position, index) => {
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(position[key] - longNamePositions[index][key]) < 0.5, `Header controls stay fixed with long names and two-digit positions at ${width}x${height}`);
    });
    assert.equal(await evaluate(`document.querySelector('.player-drawer-title').title`), fixture[9].playerName);
    await evaluate(`for (let step = 0; step < 9; step++) document.querySelector('[aria-label="Previous player"]').click()`);
    await until(`document.querySelector('.player-drawer-title').textContent === 'Player 01' && !!document.querySelector('.player-drawer-featured')`);
    const metrics = await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"]'), body = document.querySelector('.player-drawer-body'), rect = dialog.getBoundingClientRect(), close = document.querySelector('.player-drawer-close').getBoundingClientRect(); return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, dialogWidth: rect.width, closeWidth: close.width, closeHeight: close.height, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight }; })()`);
    assert.equal(metrics.documentWidth, width);
    assert.equal(metrics.documentHeight, height);
    assert.ok(metrics.left >= 0 && metrics.right <= width && metrics.top >= 0 && metrics.bottom <= height);
    assert.ok(metrics.closeWidth >= 44 && metrics.closeHeight >= 44);
    assert.equal(metrics.dialogWidth, width * (width < 768 ? 1 : width < 1024 ? 0.75 : 0.5));
    assert.equal(await evaluate(`(() => {
      const avatar = document.querySelector('.player-drawer-avatar'), a = avatar.getBoundingClientRect(), identity = document.querySelector('.player-drawer-identity').getBoundingClientRect();
      const overview = document.querySelector('.player-drawer-overview').getBoundingClientRect(), details = document.querySelector('.player-drawer-detail-sections').getBoundingClientRect();
      return a.width === a.height && getComputedStyle(avatar).borderRadius === '50%' && a.right <= identity.left && (innerWidth < 768 ? overview.bottom <= details.top : overview.right <= details.left);
    })()`), true, "Circular initial on the left; overview and detail columns stack on mobile");
    assert.equal(await evaluate(`(() => { const body = document.querySelector('.player-drawer-body'); return body.scrollWidth <= body.clientWidth; })()`), true, "Statistics stay within the drawer width");
    assert.equal(await evaluate(`[...document.querySelectorAll('.player-drawer-mode button')].every(el => el.getBoundingClientRect().height >= 44)`), true);
    assert.equal(await evaluate(`(() => {
      const nav = document.querySelector('.player-drawer-navigation').getBoundingClientRect(), header = document.querySelector('.player-drawer-header').getBoundingClientRect(), body = document.querySelector('.player-drawer-body').getBoundingClientRect();
      return nav.top >= header.top && nav.bottom <= header.bottom && body.height > 0 && [...document.querySelectorAll('.player-drawer-navigation button')].every(button => button.getBoundingClientRect().height >= (innerWidth < 768 ? 44 : 32) && button.getBoundingClientRect().right <= innerWidth);
    })()`), true, "Navigation sits beside the name in the header, with mobile touch targets");
    await writeFile(`${output}/drawer-${width}x${height}-averages.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await switchMode("totals");
    await assertSeason(seasonFixture(1), "totals");
    await writeFile(`${output}/drawer-${width}x${height}-totals.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await evaluate(`document.querySelector('.player-drawer-body').scrollTop = 9999`);
    assert.equal(await evaluate(`(() => {const body = document.querySelector('.player-drawer-body'); return body.scrollTop + body.clientHeight >= body.scrollHeight - 1;})()`), true);
    await writeFile(`${output}/drawer-${width}x${height}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await click(".player-drawer-close");
    await closed();
    results.push(metrics);
  }
  // Missing stats, zero games, absent team and a long name stay readable.
  await search("Very Long");
  await until(`document.querySelectorAll('tbody tr').length === 1`);
  // Keyboard activation keeps this layout check independent of sticky-header hit testing.
  await open(undefined, true, true);
  await assertSeason(seasonFixture(90), "averages");
  assert.equal(await evaluate(`!!document.querySelector('.player-drawer-empty')`), true);
  await switchMode("totals");
  await assertSeason(seasonFixture(90), "totals");
  assert.equal(await evaluate(`document.querySelector('.player-drawer').scrollWidth <= innerWidth`), true);
  await writeFile(`${output}/long-name-360x480.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await key("Escape", "Escape", 27);
  await closed();

  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  touchMode = false;
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await search("Player 01");
  await until(`document.querySelectorAll('tbody tr').length === 1`);
  await open();
  await assertSeason(seasonFixture(1), "averages");
  await switchMode("totals");
  await assertSeason(seasonFixture(1), "totals");
  // A real backdrop click must dismiss without clicking the underlying table.
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 20, y: 200, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 20, y: 200, button: "left", clickCount: 1 });
  await closed();

  for (const mode of ["error", "notfound", "malformed", "wrongplayer"]) {
    detailMode = mode;
    await open(undefined, false);
    await until(`!!document.querySelector('.player-drawer-body [role="alert"]')`);
    assert.equal(await evaluate(`document.querySelectorAll('.player-drawer-featured').length`), 0);
    if (mode === "notfound") assert.match(await evaluate(`document.querySelector('.player-drawer-body [role="alert"]').textContent`), /no longer available/);
    detailMode = "ready";
    await click(".player-drawer-retry");
    await until(`!!document.querySelector('.player-drawer-featured')`);
    await assertSeason(seasonFixture(1), "averages");
    await key("Escape", "Escape", 27);
    await closed();
  }

  detailMode = "no-totals";
  await open();
  await assertSeason({ ...seasonFixture(1), totals: null }, "averages");
  await switchMode("totals");
  await assertSeason({ ...seasonFixture(1), totals: null }, "totals");
  assert.match(await evaluate(`document.querySelector('.player-drawer-empty').textContent`), /totals are unavailable/);
  await key("Escape", "Escape", 27);
  await closed();

  // Closing a pending request and opening a different player cannot show the old data.
  detailMode = "hold";
  await open(undefined, false);
  await until(`document.querySelector('.player-drawer-body').getAttribute('aria-busy') === 'true'`);
  await until(`document.querySelector('.player-drawer-body').textContent.includes('Loading season statistics')`);
  assert.ok(heldDetail);
  await key("Escape", "Escape", 27);
  await closed();
  detailMode = "ready";
  await search("Player 02");
  await until(`document.querySelector('tbody .leaderboard-player-button')?.textContent.trim() === 'Player 02'`);
  await open();
  await fulfill(heldDetail.requestId, heldDetail.details).catch((error) => {
    if (!/Invalid InterceptionId|Invalid state/.test(error.message)) throw error;
  });
  await assertSeason(seasonFixture(2), "averages");
  await key("Escape", "Escape", 27);
  await closed();
  await search("Player 0");
  await until(`document.querySelectorAll('.leaderboard-table-region tbody tr').length === 9`);
  await open();
  await switchMode("totals");
  detailMode = "hold";
  heldDetail = null;
  await evaluate(`void (window.currentOverview = document.querySelector('.player-drawer-overview'))`);
  const displayedSeason = `JSON.stringify({name: document.querySelector('.player-drawer-title').textContent, position: document.querySelector('.player-drawer-position').textContent, values: [...document.querySelectorAll('.player-drawer [data-stat]')].map(cell => cell.textContent)})`;
  const seasonBeforeNavigation = await evaluate(displayedSeason);
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-body').getAttribute('aria-busy') === 'true'`);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-overview') === window.currentOverview`), true, "Navigation retains the statistics panel while loading");
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer [data-stat]').length`), 26, "The statistics layout stays mounted while loading");
  assert.equal(await evaluate(displayedSeason), seasonBeforeNavigation, "Name, position and numbers stay together until the next player is ready");
  assert.match(await evaluate(`document.querySelector('.player-drawer-body [role="status"]').textContent`), /Player 02/);
  assert.ok(heldDetail);
  detailMode = "ready";
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 03' && !!document.querySelector('.player-drawer-featured')`);
  await fulfill(heldDetail.requestId, heldDetail.details).catch((error) => {
    if (!/Invalid InterceptionId|Invalid state/.test(error.message)) throw error;
  });
  await assertSeason(seasonFixture(3), "totals");
  assert.equal(await evaluate(`document.querySelector('.player-drawer-overview') === window.currentOverview`), true, "Receiving the next player's statistics updates the existing glass panel");
  detailMode = "error";
  await click('[aria-label="Next player"]');
  await until(`!!document.querySelector('.player-drawer-body [role="alert"]')`);
  detailMode = "ready";
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 05' && !!document.querySelector('.player-drawer-featured')`);
  await assertSeason(seasonFixture(5), "totals");
  await evaluate(`for (let step = 0; step < 4; step++) document.querySelector('[aria-label="Next player"]').click()`);
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 09' && !!document.querySelector('.player-drawer-featured')`);
  await assertSeason(seasonFixture(9), "totals");
  const atEndRequests = detailRequests;
  assert.equal(await evaluate(`document.querySelector('[aria-label="Next player"]').getAttribute('aria-disabled')`), "true");
  await click('[aria-label="Next player"]');
  assert.equal(detailRequests, atEndRequests);
  await evaluate(`document.querySelector('[aria-label="Previous player"]').focus()`);
  await key("Enter", "Enter", 13);
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 08' && !!document.querySelector('.player-drawer-featured')`);
  await key(" ", "Space", 32);
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 07' && !!document.querySelector('.player-drawer-featured')`);
  await assertSeason(seasonFixture(7), "totals");
  await key("Escape", "Escape", 27);
  await closed();

  // Game log uses the same request and supports keyboard tabs, chart selection,
  // statistical sorting, horizontal scrolling, and player navigation.
  await open();
  const requestsBeforeLog = detailRequests;
  await evaluate(`document.querySelector('.player-drawer-tabs [role="tab"]').focus()`);
  await key("ArrowRight", "ArrowRight", 39);
  await until(`document.activeElement.textContent === 'Game log' && !!document.querySelector('.player-game-table')`);
  await assertGames(seasonFixture(1));
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer-mode').length`), 0);
  assert.equal(await evaluate(`document.querySelectorAll('.player-game-point').length`), 6, "Zero-minute performances remain in the chart");
  const winColor = await evaluate(`getComputedStyle(document.querySelector('.player-game-outcome-w')).color`);
  const lossColor = await evaluate(`getComputedStyle(document.querySelector('.player-game-outcome-l')).color`);
  assert.equal(winColor, "rgb(23, 102, 60)");
  assert.equal(lossColor, "rgb(163, 44, 50)");
  await evaluate(`document.querySelector('.player-game-point').focus()`);
  await key("Enter", "Enter", 13);
  assert.equal(await evaluate(`document.querySelectorAll('.player-game-table tr[data-highlighted]').length`), 1);
  assert.match(await evaluate(`document.querySelector('.player-game-chart-detail').textContent`), /Player 1/);
  await evaluate(`(() => { const select = document.querySelector('.player-game-metric select'); select.value = 'efficiencyIndex'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('.player-game-chart h3').textContent === 'Efficiency by game'`);
  assert.equal(await evaluate(`document.querySelectorAll('.player-game-point').length`), 6);
  assert.match(await evaluate(`document.querySelector('.player-game-chart-svg').textContent`), /-2/);
  const logChartOrder = await evaluate(`[...document.querySelectorAll('.player-game-point')].map(point => point.getAttribute('aria-label'))`);
  await click('.player-game-table [aria-label="Sort by points"]');
  assert.equal(await evaluate(`document.querySelector('.player-game-table th[aria-sort]').getAttribute('aria-sort')`), "descending");
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.player-game-table [data-game-stat="points"]')].map(cell => Number(cell.textContent))`), [12, 11, 3, 2, 0, 0]);
  await click('.player-game-table [aria-label="Sort by points"]');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.player-game-table [data-game-stat="points"]')].map(cell => Number(cell.textContent))`), [0, 0, 2, 3, 11, 12]);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.player-game-point')].map(point => point.getAttribute('aria-label'))`), logChartOrder, "Table sorting does not reorder the chronological chart");
  await click('.player-game-reset');
  await assertGames(seasonFixture(1));
  await click('.player-game-table [aria-label="Sort by date"]');
  assert.equal(await evaluate(`document.querySelector('.player-game-table tbody tr:last-child td:first-child').textContent`), "—", "Missing dates remain last in ascending order");
  await click('.player-game-reset');
  assert.equal(detailRequests, requestsBeforeLog, "Tab, chart and sorting interactions reuse the loaded snapshot");

  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [360, 480]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
    await evaluate(`document.querySelector('.player-drawer-body').scrollTop = 0`);
    const metrics = await evaluate(`(() => { const body = document.querySelector('.player-drawer-body'), region = document.querySelector('.player-game-table-region'); return { documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, bodyWidth: body.clientWidth, bodyScrollWidth: body.scrollWidth, tableWidth: region.clientWidth, tableScrollWidth: region.scrollWidth }; })()`);
    assert.equal(metrics.documentWidth, width);
    assert.ok(metrics.bodyScrollWidth <= metrics.bodyWidth, "Only the game table scrolls horizontally");
    assert.ok(metrics.tableScrollWidth > metrics.tableWidth);
    await writeFile(`${output}/game-log-${width}x${height}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await evaluate(`document.querySelector('.player-game-table-region').scrollLeft = 9999`);
    assert.ok(await evaluate(`document.querySelector('.player-game-table-region').scrollLeft > 0`));
    await evaluate(`document.querySelector('.player-game-table-region').focus()`);
    await key("Home", "Home", 36);
    await evaluate(`document.querySelector('.player-game-table-region').scrollLeft = 0`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  detailMode = "hold";
  heldDetail = null;
  await evaluate(`void (window.currentGameLog = document.querySelector('.player-game-log'))`);
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-body').getAttribute('aria-busy') === 'true'`);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-title').textContent`), "Player 01", "The displayed name stays with its game history while loading");
  assert.equal(await evaluate(`document.querySelector('.player-game-log') === window.currentGameLog`), true, "Loading the next player preserves the current game log");
  await assertGames(seasonFixture(1));
  assert.match(await evaluate(`document.querySelector('.player-drawer-body').textContent`), /Loading game history/);
  detailMode = "ready";
  await click('[aria-label="Next player"]');
  await until(`document.querySelector('.player-drawer-title').textContent === 'Player 03' && !!document.querySelector('.player-game-table')`);
  await fulfill(heldDetail.requestId, heldDetail.details).catch((error) => {
    if (!/Invalid InterceptionId|Invalid state/.test(error.message)) throw error;
  });
  await assertGames(seasonFixture(3));
  assert.equal(await evaluate(`document.querySelector('.player-drawer-tabs [aria-selected="true"]').textContent`), "Game log");
  for (const mode of ["error", "malformed-history"]) {
    detailMode = mode;
    await click('[aria-label="Next player"]');
    await until(`!!document.querySelector('.player-drawer-body [role="alert"]')`);
    assert.match(await evaluate(`document.querySelector('.player-drawer-body [role="alert"]').textContent`), /game history/);
    detailMode = "ready";
    await click('.player-drawer-retry');
    await until(`!!document.querySelector('.player-game-table')`);
  }
  await key("Escape", "Escape", 27);
  await closed();
  await search("Very Long");
  await until(`document.querySelectorAll('.leaderboard-table tbody tr').length === 1`);
  await open();
  await showGameLog();
  assert.match(await evaluate(`document.querySelector('.player-drawer-empty').textContent`), /No game history available/);
  assert.equal(await evaluate(`document.querySelectorAll('.player-game-chart, .player-game-table').length`), 0);
  await key("Escape", "Escape", 27);
  await closed();
  assert.equal(requests, requestsBefore, "Drawer interactions, sorting and filters must not refetch the leaderboard");
  assert.deepEqual(errors, []);
  await writeFile(`${output}/results.json`, JSON.stringify({ checks: ["slide-in and slide-out transitions", "exit retains player content", "reduced motion", "all 25 real API statistics in both modes", "four featured metrics", "whole-row click", "Enter and Space", "Escape, close button and backdrop", "focus trap and restoration", "selected row", "filters, sort and both scroll axes preserved", "seven viewports and touch taps", "scrollable body", "long name and incomplete stats", "zeroes, percentages and negative efficiency", "mode switch without refetch", "loading, errors, 404 and retry", "malformed and mismatched identities", "missing totals", "stale request cancellation"], entrance, results, errors }, null, 2));
  console.log(`PASS: season statistics, all 25 game statistics against DScore JSON, chart interactions, W/L colors, game sorting, loading/error/empty states, stale history cancellation and seven viewports. Artifacts: ${output}`);
} catch (error) {
  console.error(await evaluate(`({ activeElement: document.activeElement.outerHTML.slice(0, 1000), selected: document.querySelectorAll('tr[data-selected]').length, dialogTitle: document.querySelector('.player-drawer-title')?.textContent, errors: ${JSON.stringify(errors)} })`));
  await writeFile(`${output}/failure.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  throw error;
} finally {
  await send("Fetch.disable");
  ws.close();
}
