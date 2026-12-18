import assert from "node:assert/strict";
import test from "node:test";
import { calendarDayValue, contestIdValue, scheduleHref, scheduleQuery } from "../src/lib/game-navigation.ts";
import { parseGameDetailsResponse } from "../src/lib/game-details.ts";

const game = (patch = {}) => ({
  contestId: 18328, round: 1, time: "2026-12-16T23:30:00Z",
  firstTeamId: 4851, secondTeamId: 4854, firstTeamName: "Borac", secondTeamName: "BKK Radnički",
  gameStatus: "completed", score: null, winnerId: null,
  firstTeam: null, secondTeam: null, playersByTeam: [], ...patch,
});

test("game details verify the requested DScore identity and preserve the endpoint payload", () => {
  const payload = game({ firstTeam: { id: 123, points: 80 }, secondTeam: { id: 456, points: 70 },
    kssLiveId: 999, playersByTeam: [{ teamName: null, players: [{ playerId: 5, points: 0 }] }] });
  assert.deepEqual(parseGameDetailsResponse(payload, 18328), payload);
  assert.throws(() => parseGameDetailsResponse(payload, 999), /Invalid game details/);
});

test("upcoming, postponed and incomplete completed games remain valid without statistics", () => {
  for (const gameStatus of ["unplayed", "postponed", "completed", "unknown"]) {
    const payload = game({ gameStatus });
    assert.deepEqual(parseGameDetailsResponse(payload, 18328), payload);
  }
});

test("malformed detail envelopes are rejected instead of displayed as missing statistics", () => {
  for (const patch of [{ firstTeam: [] }, { secondTeam: "bad" }, { playersByTeam: null },
    { playersByTeam: [{}] }, { playersByTeam: [{ teamName: "Borac", players: [null] }] }]) {
    assert.throws(() => parseGameDetailsResponse(game(patch), 18328));
  }
  assert.throws(() => parseGameDetailsResponse(null, 18328));
});

test("navigation accepts real dates and positive PostgreSQL IDs only", () => {
  assert.equal(calendarDayValue("2028-02-29"), "2028-02-29");
  for (const value of [null, "2026-02-29", "2026-04-31", "2026-13-01", "2026-2-01", "bad"]) {
    assert.equal(calendarDayValue(value), null);
  }
  assert.equal(contestIdValue("2147483647"), 2147483647);
  for (const value of [null, "0", "-1", "01", "1.5", "1e3", "2147483648", "99999999999999999999"]) {
    assert.equal(contestIdValue(value), null);
  }
});

test("return links preserve the selected date and team without accepting arbitrary destinations", () => {
  assert.equal(scheduleHref("2026-12-17", "4851"), "/games?date=2026-12-17&team=4851");
  assert.equal(scheduleHref("2026-12-17", "https://example.com"), "/games?date=2026-12-17");
  assert.equal(scheduleHref(null), "/games");
  assert.equal(`/games/18328?${scheduleQuery("2026-12-17", "4851")}`, "/games/18328?date=2026-12-17&team=4851");
});
