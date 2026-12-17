// Start the web app and Chrome with --remote-debugging-port=9333, then run:
// DRAWER_APP_URL=http://127.0.0.1:3000 node tests/browser/player-drawer.mjs
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const appUrl = process.env.DRAWER_APP_URL ?? "http://127.0.0.1:3000";
const browserUrl = process.env.DRAWER_BROWSER_URL ?? "http://127.0.0.1:9333";
const output = process.env.DRAWER_OUTPUT ?? "/private/tmp/courtside-task541/browser";
await mkdir(output, { recursive: true });
const tabs = await (await fetch(`${browserUrl}/json/list`)).json();
const ws = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
let requests = 0;
let fixtureMode = false;
let touchMode = false;
const fixture = Array.from({ length: 90 }, (_, i) => ({
  playerId: i + 1,
  playerName: i === 89 ? "Đorđe Very Long Name ".repeat(5).trim() : `Player ${String(i + 1).padStart(2, "0")}`,
  teamName: i % 2 ? "Team B" : "Team A",
  gamesPlayed: i === 89 ? 0 : 6,
  averages: i === 89 ? null : { points: i, minutes: 20, total_rebounds: 5, assists: 2, steals: 0, blocks: 0, turnovers: 1, field_goal_percentage: 46.7, three_point_percentage: 30, free_throw_percentage: 80, efficiency_index: -2.5 },
}));
fixture[89].teamName = "";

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
    requests++;
    const { requestId } = message.params;
    const action = fixtureMode
      ? send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(fixture)).toString("base64") })
      : send("Fetch.continueRequest", { requestId });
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
async function closed() {
  await until(`!(${isOpen})`);
  await until(`document.activeElement === window.drawerOpener`);
  assert.equal(await evaluate(`document.querySelectorAll('tr[data-selected]').length`), 0);
}
async function rememberOpener(selector) {
  await evaluate(`void (window.drawerOpener = document.querySelector(${JSON.stringify(selector)}).closest('tr').querySelector('.leaderboard-player-button'))`);
}
async function open(selector = "tbody tr:first-child .leaderboard-player-button") {
  await rememberOpener(selector);
  await click(selector);
  await until(isOpen);
  await until(`document.activeElement === document.querySelector('.player-drawer-close')`);
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]').getAttribute('aria-modal')`), "true");
  assert.equal(await evaluate(`document.querySelectorAll('tr[data-selected]').length`), 1);
}
const results = [];
try {
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Network.enable")]);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/leaderboard", requestStage: "Request" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${appUrl}/players` });
  await until(`document.querySelectorAll('tbody tr').length > 0`);
  await evaluate(`document.querySelector('thead th:last-child button').focus()`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement === document.querySelector('tbody .leaderboard-player-button')`);
  await open();
  const liveName = await evaluate(`window.drawerOpener.textContent.trim()`);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-title').textContent`), liveName);
  await key("Escape", "Escape", 27);
  await closed();
  results.push({ livePlayer: liveName });

  fixtureMode = true;
  await send("Page.reload");
  await until(`document.querySelectorAll('tbody tr').length === 90`);
  await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  const requestsBefore = requests;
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
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.className === 'player-drawer-body'`);
  await key("Tab", "Tab", 9);
  await until(`document.activeElement.className === 'player-drawer-close'`);
  await key("Tab", "Tab", 9, true);
  await until(`document.activeElement.className === 'player-drawer-body'`);
  await key("Escape", "Escape", 27);
  await closed();
  assert.equal(await evaluate(snapshot), before, "Dismissal preserves all table state and both scroll axes");
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), "2px");
  // Enter and Space activate the native player button after focus restoration.
  for (const [name, code, keyCode] of [["Enter", "Enter", 13], [" ", "Space", 32]]) {
    await key(name, code, keyCode);
    await until(isOpen);
    await until(`document.activeElement.className === 'player-drawer-close'`);
    await click(".player-drawer-close");
    await closed();
    assert.equal(await evaluate(snapshot), before);
  }
  await click(".leaderboard-action");
  await until(`document.querySelectorAll('tbody tr').length === 90`);

  for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [768, 1024], [390, 844], [360, 800], [360, 480]]) {
    touchMode = width < 768;
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: touchMode });
    await evaluate(`document.querySelector('.leaderboard-table-region').scrollTop = 0`);
    await open();
    const metrics = await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"]'), body = document.querySelector('.player-drawer-body'), rect = dialog.getBoundingClientRect(), close = document.querySelector('.player-drawer-close').getBoundingClientRect(); return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, dialogWidth: rect.width, closeWidth: close.width, closeHeight: close.height, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight }; })()`);
    assert.equal(metrics.documentWidth, width);
    assert.equal(metrics.documentHeight, height);
    assert.ok(metrics.left >= 0 && metrics.right <= width && metrics.top >= 0 && metrics.bottom <= height);
    assert.ok(metrics.closeWidth >= 44 && metrics.closeHeight >= 44);
    assert.equal(metrics.dialogWidth, width * (width < 768 ? 1 : width < 1024 ? 0.75 : 0.5));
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
  await open();
  assert.equal(await evaluate(`document.querySelector('.player-drawer-title').textContent`), fixture[89].playerName);
  assert.equal(await evaluate(`document.querySelector('.player-drawer-team').textContent`), "Team unavailable");
  assert.match(await evaluate(`document.querySelector('.player-drawer-description').textContent`), /0 games played/);
  assert.equal(await evaluate(`[...document.querySelectorAll('.player-drawer-stats dd')].every(el => el.textContent === '—')`), true);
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
  assert.equal(await evaluate(`document.querySelector('.player-drawer-stats dd').textContent`), "20.0");
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer-stats dd')[1].textContent`), "0.0");
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer-stats dd')[7].textContent`), "46.7%");
  assert.equal(await evaluate(`document.querySelectorAll('.player-drawer-stats dd')[10].textContent`), "-2.5");
  // A real backdrop click must dismiss without clicking the underlying table.
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 20, y: 200, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 20, y: 200, button: "left", clickCount: 1 });
  await closed();
  assert.equal(requests, requestsBefore, "Opening, dismissal, sorting and filters must not refetch");
  assert.deepEqual(errors, []);
  await writeFile(`${output}/results.json`, JSON.stringify({ checks: ["live player", "whole-row click", "Enter and Space", "Escape, close button and backdrop", "focus trap and restoration", "selected row", "filters, sort and both scroll axes preserved", "seven viewports", "scrollable body", "long name and incomplete stats", "zeroes, percentages and negative efficiency", "no refetches"], results, errors }, null, 2));
  console.log(`PASS: player drawer interactions and seven viewports. Artifacts: ${output}`);
} catch (error) {
  console.error(await evaluate(`({ activeElement: document.activeElement.outerHTML.slice(0, 1000), selected: document.querySelectorAll('tr[data-selected]').length, dialogTitle: document.querySelector('.player-drawer-title')?.textContent, errors: ${JSON.stringify(errors)} })`));
  await writeFile(`${output}/failure.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  throw error;
} finally {
  await send("Fetch.disable");
  ws.close();
}
