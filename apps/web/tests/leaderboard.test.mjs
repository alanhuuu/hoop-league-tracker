import assert from "node:assert/strict";
import test from "node:test";
import {
  formatAverage,
  normalizePlayerName,
  parseLeaderboardResponse,
  selectLeaderboardPlayers,
} from "../src/lib/stats.ts";

function player(playerId, playerName, points, overrides = {}) {
  return { playerId, playerName, teamName: "Team A", gamesPlayed: 6, averages: { points }, ...overrides };
}

const ids = (rows) => rows.map((row) => row.playerId);

test("search ignores case, whitespace and Serbian accents, including đ/dj", () => {
  const players = [player(1, "Nikola Jokić", 20), player(2, "Đorđe Đorđević", 10)];
  assert.equal(normalizePlayerName(" ČĆŠŽĐ "), "ccszdj");
  assert.deepEqual(ids(selectLeaderboardPlayers(players, " JOKIC ", "", "points", "desc")), [1]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "djordje djordjevic", "", "points", "desc")), [2]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "Jokic\u0301", "", "points", "desc")), [1]);
});

test("search and team filtering combine before ordering without mutating the response", () => {
  const players = [player(1, "Marko One", 9), player(2, "Marko Two", 21, { teamName: "Team B" }), player(3, "Other", 30)];
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "marko", "Team B", "points", "desc")), [2]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "missing", "", "points", "desc")), []);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "points", "desc")), [3, 2, 1]);
  assert.deepEqual(ids(players), [1, 2, 3]);
});

test("numerical sorting preserves zeroes, decimals and negatives and always puts missing values last", () => {
  const players = [
    player(7, "Missing", undefined), player(4, "Ten", 10), player(3, "Zero", 0),
    player(2, "Null", null), player(1, "Negative", -2.5), player(5, "Decimal", 9.5),
    player(6, "No averages", 0, { averages: null }),
  ];
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "points", "asc")), [1, 3, 5, 4, 2, 6, 7]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "points", "desc")), [4, 5, 3, 1, 2, 6, 7]);
});

test("ties consistently use player ID and games played sorts numerically", () => {
  const players = [player(3, "Three", 9, { gamesPlayed: 10 }), player(1, "One", 9, { gamesPlayed: 2 }), player(2, "Two", 9, { gamesPlayed: 0 })];
  for (const direction of ["asc", "desc"]) {
    assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "points", direction)), [1, 2, 3]);
  }
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "gamesPlayed", "asc")), [2, 1, 3]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "gamesPlayed", "desc")), [3, 1, 2]);
});

test("player and team columns sort as text, with missing teams last", () => {
  const players = [player(1, "Živko", 1, { teamName: "Zeta" }), player(2, "Ana", 2, { teamName: "Alpha" }), player(3, "Marko", 3, { teamName: "" })];
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "playerName", "asc")), [2, 3, 1]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "playerName", "desc")), [1, 3, 2]);
  assert.deepEqual(ids(selectLeaderboardPlayers(players, "", "", "teamName", "desc")), [1, 2, 3]);
});

test("formatting distinguishes missing values from zero and uses the stored 0–100 percentage scale", () => {
  assert.equal(formatAverage(null, "points"), "—");
  assert.equal(formatAverage(undefined, "points"), "—");
  assert.equal(formatAverage(0, "points"), "0.0");
  assert.equal(formatAverage(-2.5, "efficiency_index"), "-2.5");
  assert.equal(formatAverage(46.7, "field_goal_percentage"), "46.7%");
});

test("response parsing accepts empty and incomplete stats while preserving additional averages", () => {
  assert.deepEqual(parseLeaderboardResponse([]), []);
  const players = [player(1, "Player", 0, { averages: { points: 0, assists: null, fouls_drawn: 2 } }), player(2, "Other", 0, { averages: null })];
  assert.deepEqual(parseLeaderboardResponse(players), players);
});

test("malformed responses and duplicate identities fail instead of producing misleading rows", () => {
  for (const response of [
    { error: "Failed" }, [null], [player(1, "Player", "10")],
    [player(1, "Player", NaN)], [player(1, "Player", Infinity)],
    [player(1, "Player", 10, { gamesPlayed: -1 })],
    [player(1, "Player", 10, { gamesPlayed: 1.5 })],
    [player(1, " ", 10)], [player(1, "Player", 10), player(1, "Duplicate", 20)],
  ]) assert.throws(() => parseLeaderboardResponse(response));
});
