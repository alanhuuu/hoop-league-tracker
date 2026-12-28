// With Chrome on :9333 and the app on :3000:
// node --env-file=.env.local tests/browser/saved-players.mjs
// Creates temporary username/password accounts and removes them afterward.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createDb, eq } from "@courtside/db";
import { user } from "@courtside/db/schema";

const appURL = process.env.SAVED_APP_URL ?? "http://localhost:3000";
const browserURL = process.env.SAVED_BROWSER_URL ?? "http://127.0.0.1:9333";
const output = process.env.SAVED_OUTPUT ?? "/private/tmp/courtside-saved-players";
const tag = randomBytes(5).toString("hex");
const username = `saved_${tag}`;
const otherUsername = `other_${tag}`;
const usernames = [username, otherUsername];
const password = randomBytes(24).toString("base64");
const version = await (await fetch(`${browserURL}/json/version`)).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
let nextId = 0;
const pending = new Map();
const contexts = [];
const exceptions = [];
const loaded = new Map();
let failNextSave = false;

function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
ws.addEventListener("message", ({ data }) => {
  const event = JSON.parse(data);
  if (event.id) {
    const call = pending.get(event.id);
    pending.delete(event.id);
    if (event.error) call.reject(new Error(`Browser command failed: ${event.error.code}`));
    else call.resolve(event.result);
  }
  if (event.method === "Runtime.exceptionThrown") exceptions.push(event.params.exceptionDetails.text);
  if (event.method === "Page.loadEventFired") { loaded.get(event.sessionId)?.(); loaded.delete(event.sessionId); }
  if (event.method === "Fetch.requestPaused") {
    const { requestId, request } = event.params;
    if (failNextSave && request.method === "DELETE") {
      failNextSave = false;
      void send("Fetch.fulfillRequest", { requestId, responseCode: 503, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from('{"error":"Test unavailable"}').toString("base64") }, event.sessionId);
    } else void send("Fetch.continueRequest", { requestId }, event.sessionId);
  }
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function page() {
  const { browserContextId } = await send("Target.createBrowserContext");
  contexts.push(browserContextId);
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Runtime.enable", {}, sessionId);
  await send("Page.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  return sessionId;
}
async function evaluate(session, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, session);
  if (result.exceptionDetails) throw new Error("Browser evaluation failed");
  return result.result.value;
}
async function waitFor(session, expression, label) {
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate(session, expression)) return; } catch {}
    await pause(150);
  }
  await screenshot(session, "failure");
  throw new Error(`Timed out: ${label}. Page: ${await evaluate(session, "document.body.innerText.slice(0, 500)")}. Exceptions: ${exceptions.join(", ")}`);
}
async function navigate(session, path) {
  const load = new Promise((resolve) => loaded.set(session, resolve));
  await send("Page.navigate", { url: path.startsWith("http") ? path : appURL + path }, session);
  await load;
}
async function screenshot(session, name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, session);
  await writeFile(`${output}/${name}.png`, Buffer.from(data, "base64"));
}
async function clickSubmit(session) {
  const point = await evaluate(session, `(() => {
    const button = document.querySelector('.sign-in-panel form button[type="submit"]');
    if (!button || button.disabled) throw new Error('An enabled native submit button is required');
    button.scrollIntoView({ block: 'center' });
    const rect = button.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point }, session);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point }, session);
}
async function submitAccount(session, name, { create = false, secret = password } = {}) {
  await waitFor(session, '!!document.querySelector("#sign-in-username") && document.querySelector(".account-control")?.getAttribute("aria-label") !== "Loading account"', "hydrated sign-in form");
  if (create) {
    await evaluate(session, 'document.querySelector(".sign-in-text-action").click()');
    await waitFor(session, 'document.querySelector("#sign-in-title").textContent === "Create account"', "registration form");
  }
  for (const [selector, value] of [["#sign-in-username", name], ["#sign-in-password", secret]]) {
    await evaluate(session, `document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value }, session);
  }
  await pause(50);
  await clickSubmit(session);
}

let db;
try {
  await mkdir(output, { recursive: true });
  const players = await (await fetch(`${appURL}/api/leaderboard`)).json();
  assert.ok(players.length, "populate the local leaderboard before running this test");
  const player = players[0];
  const star = `.leaderboard-player-name .player-star[aria-label=${JSON.stringify(`Star ${player.playerName}`)}]`;
  const unstar = `.leaderboard-player-name .player-star[aria-label=${JSON.stringify(`Unstar ${player.playerName}`)}]`;
  const first = await page();
  await navigate(first, "/players");
  await waitFor(first, '!!document.querySelector(".leaderboard-player-name .player-star:not(:disabled)")', "signed-out leaderboard");
  await evaluate(first, `document.querySelector(${JSON.stringify(star)}).click()`);
  await waitFor(first, 'location.pathname === "/sign-in"', "star sign-in prompt");
  assert.equal(await evaluate(first, 'new URL(location.href).searchParams.get("save")'), String(player.playerId));
  await screenshot(first, "sign-in-desktop");
  assert.equal(await evaluate(first, 'document.querySelectorAll("input[type=email]").length'), 0, "registration needs no email");
  await submitAccount(first, username, { create: true });
  await waitFor(first, `!!document.querySelector(${JSON.stringify(unstar)}) && !location.search.includes("save=")`, "original star saved after creating account");
  assert.deepEqual(await evaluate(first, 'fetch("/api/saved-players").then(r => r.json())'), [player.playerId]);
  assert.equal(await evaluate(first, '!!document.querySelector("[role=dialog]")'), false, "starring should not open the drawer");
  const reloaded = new Promise((resolve) => loaded.set(first, resolve));
  await send("Page.reload", {}, first);
  await reloaded;
  await waitFor(first, `!!document.querySelector(${JSON.stringify(unstar)})`, "star persists after reload");
  await waitFor(first, '!!document.querySelector(".leaderboard-action[aria-pressed]:not(:disabled)")', "saved filter ready");
  await evaluate(first, 'document.querySelector(".leaderboard-action[aria-pressed]").click()');
  await waitFor(first, 'document.querySelectorAll(".leaderboard-table tbody tr").length === 1', "starred filter");
  await screenshot(first, "starred-desktop");
  await evaluate(first, 'document.querySelector(".leaderboard-player-button").click()');
  await waitFor(first, '!!document.querySelector(".player-drawer-name .player-star[aria-pressed=true]:not(:disabled)")', "drawer star synced");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/saved-players/*", requestStage: "Request" }] }, first);
  failNextSave = true;
  await evaluate(first, 'document.querySelector(".player-drawer-name .player-star").click()');
  await waitFor(first, '!!document.querySelector(".saved-players-error") && !!document.querySelector(".player-drawer-name .player-star[aria-pressed=true]:not(:disabled)")', "failed save rolls back");
  await send("Fetch.disable", {}, first);
  await evaluate(first, 'document.querySelector(".player-drawer-close").click()');
  await waitFor(first, '!document.querySelector("[role=dialog]")', "drawer closed");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, first);
  await screenshot(first, "starred-mobile");
  assert.equal(await evaluate(first, 'document.documentElement.scrollWidth <= innerWidth'), true, "mobile page must not overflow horizontally");

  const second = await page();
  await navigate(second, "/sign-in");
  await waitFor(second, '!!document.querySelector("#sign-in-username") && document.querySelector(".account-control")?.getAttribute("aria-label") !== "Loading account"', "hydrated sign-in form");
  assert.equal(await evaluate(second, 'document.querySelector(".sign-in-panel button[type=submit]").disabled'), true, "empty credentials disable sign-in");
  assert.equal(await evaluate(second, 'getComputedStyle(document.querySelector(".sign-in-panel button[type=submit]")).opacity'), "0.5", "disabled sign-in is grayed out");
  await evaluate(second, 'document.querySelector("#sign-in-username").focus()');
  await send("Input.insertText", { text: username }, second);
  assert.equal(await evaluate(second, 'document.querySelector(".sign-in-panel button[type=submit]").disabled'), true, "missing password disables sign-in");
  await evaluate(second, 'document.querySelector("#sign-in-username").select()');
  await send("Input.insertText", { text: " " }, second);
  await evaluate(second, 'document.querySelector("#sign-in-password").focus()');
  await send("Input.insertText", { text: password }, second);
  assert.equal(await evaluate(second, 'document.querySelector(".sign-in-panel button[type=submit]").disabled'), true, "blank username disables sign-in even with a password");
  await navigate(second, "/sign-in");
  await waitFor(second, '!!document.querySelector("#sign-in-username") && document.querySelector(".account-control")?.getAttribute("aria-label") !== "Loading account"', "hydrated sign-in form");
  // Validation still protects submissions made programmatically.
  await evaluate(second, 'document.querySelector(".sign-in-panel form").requestSubmit()');
  await waitFor(second, 'document.querySelector("#username-error")?.textContent === "Enter username."', "missing username error");
  assert.equal(await evaluate(second, 'document.activeElement.id'), "sign-in-username");
  await submitAccount(second, otherUsername);
  await waitFor(second, 'document.querySelector("#username-error")?.textContent === "No account associated with this username."', "unknown username error");
  await navigate(second, "/sign-in");
  await submitAccount(second, username, { secret: "incorrect-password" });
  await waitFor(second, 'document.querySelector("#password-error")?.textContent === "Incorrect password."', "incorrect password error");
  await evaluate(second, 'document.querySelector("#sign-in-password").focus(); document.querySelector("#sign-in-password").select()');
  await send("Input.insertText", { text: password }, second);
  await pause(50);
  await clickSubmit(second);
  await waitFor(second, `!!document.querySelector(${JSON.stringify(unstar)})`, "saved player in independent browser session");
  await evaluate(second, `document.querySelector(${JSON.stringify(unstar)}).click()`);
  await waitFor(second, `!!document.querySelector(${JSON.stringify(star)}) && !document.querySelector(${JSON.stringify(star)}).disabled`, "unstar from second session");
  await evaluate(first, 'window.dispatchEvent(new Event("focus"))');
  await waitFor(first, 'document.body.innerText.includes("No starred players yet")', "other session refreshes on focus");
  await evaluate(second, `document.querySelector(${JSON.stringify(star)}).click()`);
  await waitFor(second, `!!document.querySelector(${JSON.stringify(unstar)}) && !document.querySelector(${JSON.stringify(unstar)}).disabled`, "save restored");

  const other = await page();
  await navigate(other, "/sign-in");
  await submitAccount(other, otherUsername, { create: true });
  await waitFor(other, '!!document.querySelector(".account-username") && !!document.querySelector(".player-star:not(:disabled)")', "other account signed in");
  assert.deepEqual(await evaluate(other, 'fetch("/api/saved-players").then(r => r.json())'), [], "accounts must have separate saved lists");

  await evaluate(second, 'document.querySelector("button.account-control").click()');
  await waitFor(second, '!!document.querySelector("a.account-control")', "sign out");
  assert.equal(await evaluate(second, 'fetch("/api/saved-players").then(r => r.status)'), 401);
  await evaluate(first, 'window.dispatchEvent(new Event("focus"))');
  await waitFor(first, 'document.querySelectorAll(".leaderboard-table tbody tr").length === 1', "first session remains signed in");
  assert.deepEqual(exceptions, [], "no browser runtime exceptions");
  console.log("PASS: username/password registration, missing/unknown username and incorrect-password errors, sign-in intent, reload persistence, independent sessions, account isolation, rollback, filter, drawer, mobile, sign-out.");
  console.log(`Screenshots: ${output}`);
} finally {
  for (const context of contexts) await send("Target.disposeBrowserContext", { browserContextId: context });
  ws.close();
  if (process.env.DATABASE_URL) {
    db = createDb(process.env.DATABASE_URL);
    for (const username of usernames) await db.delete(user).where(eq(user.username, username));
    await db.$client.end();
  }
}
