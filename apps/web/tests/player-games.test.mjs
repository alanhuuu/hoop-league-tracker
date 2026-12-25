import assert from "node:assert/strict";
import test from "node:test";
import { formatGameDate, formatGameStat, gameResultForTeam, gameStats, parsePlayerGames, sortPlayerGames } from "../src/lib/player-games.ts";
import { parsePlayerSeasonResponse } from "../src/lib/player-season.ts";
import { dscoreGameFixture } from "./dscore-game-fixture.mjs";

const source = dscoreGameFixture();
const dated = source.map((game, index) => ({ ...game, time: index === 5 ? null : `2026-11-${String(index + 1).padStart(2, "0")}T18:00:00Z` }));

test("six DScore-derived fixture performances retain all 25 source statistics", () => {
  assert.equal(source.length, 6);
  assert.equal(gameStats.length, 25);
  const games = parsePlayerGames(source);
  assert.deepEqual(games, source);
  assert.deepEqual([games[0].matchup, games[0].points, games[0].minutes, games[0].fieldGoalsMade, games[0].fieldGoalsAttempted, games[0].fieldGoalPercentage], ["Borac – BKK Radnički", 2, 10, 0, 6, 0]);
  assert.equal(games.reduce((sum, game) => sum + game.points, 0), 38);
  assert.equal(games.reduce((sum, game) => sum + game.minutes, 0), 114);
  for (const game of games) for (const { key } of gameStats) assert.equal(formatGameStat(game[key], key), String(game[key]) + (key.endsWith("Percentage") ? "%" : ""));
});

test("the player snapshot retains history without reconstructing published summaries", () => {
  const details = parsePlayerSeasonResponse({ playerId: 15, playerName: "Avdalovic Marko", teamName: "MEGA SUPER", gamesPlayed: 99, totals: { points: 999 }, averages: { points: 10 }, games: source }, 15);
  assert.deepEqual(details.games, source);
  assert.equal(details.gamesPlayed, 99);
  assert.equal(details.totals.points, 999);
});

test("zero-minute, all-zero and negative-efficiency rows are retained; missing stats stay missing", () => {
  const zero = Object.fromEntries(gameStats.map(({ key }) => [key, 0]));
  const [game] = parsePlayerGames([{ ...source[0], ...zero, efficiencyIndex: -3, assists: null, blocks: undefined }]);
  assert.equal(game.minutes, 0);
  assert.equal(game.points, 0);
  assert.equal(game.efficiencyIndex, -3);
  assert.equal(game.assists, null);
  assert.equal(game.blocks, null);
  assert.equal(formatGameStat(game.assists, "assists"), "—");
  assert.equal(formatGameStat(0, "minutes"), "0");
  assert.equal(formatGameStat(-3, "efficiencyIndex"), "-3");
  assert.equal(formatGameStat(66.7, "fieldGoalPercentage"), "66.7%");
  assert.deepEqual(parsePlayerGames([]), []);
});

test("malformed history fails rather than appearing empty or showing invalid numbers", () => {
  for (const value of [undefined, null, {}, [null], [source[0], source[0]],
    [{ ...source[0], contestId: -1 }], [{ ...source[0], matchup: " " }],
    [{ ...source[0], time: "invalid" }], [{ ...source[0], time: 123 }],
    [{ ...source[0], points: "14" }], [{ ...source[0], minutes: 1.5 }],
    [{ ...source[0], points: -1 }], [{ ...source[0], assists: Infinity }],
    [{ ...source[0], fieldGoalPercentage: 101 }], [{ ...source[0], result: { outcome: "D", firstScore: 1, secondScore: 2 } }],
    [{ ...source[0], result: { outcome: "W", firstScore: -1, secondScore: 2 } }],
  ]) assert.throws(() => parsePlayerGames(value));
});

test("chronological and every statistical sort use raw values, stable ties and missing values last", () => {
  for (const direction of ["asc", "desc"]) {
    const sorted = sortPlayerGames(dated, "time", direction);
    assert.equal(sorted.at(-1).time, null);
    assert.equal(sorted[0].contestId, direction === "asc" ? 18328 : 18332);
    for (const { key } of gameStats) {
      const withMissing = [...dated, { ...dated[0], contestId: 999, [key]: null }];
      const sortedStats = sortPlayerGames(withMissing, key, direction);
      assert.equal(sortedStats.at(-1).contestId, 999);
      for (let index = 1; index < sortedStats.length - 1; index++) {
        const before = sortedStats[index - 1], after = sortedStats[index];
        assert.ok(direction === "asc" ? before[key] <= after[key] : before[key] >= after[key]);
        if (before[key] === after[key]) assert.ok(before.contestId > after.contestId);
      }
    }
  }
  assert.equal(dated[0].contestId, 18328, "sorting does not mutate history or chart order");
});

test("dates consistently use the league's local day", () => {
  assert.equal(formatGameDate("2026-11-01T23:30:00Z"), "Nov 02, 2026");
  assert.equal(formatGameDate(null), "—");
});

const contest = { gameStatus: "completed", firstTeam: { name: "BKK Radnički", score: 86 }, secondTeam: { name: "MEGA SUPER", score: 79 }, firstTeamId: 4854, secondTeamId: 4848, winnerId: 4854 };
test("W/L uses game-specific schedule team IDs independently of team names", () => {
  assert.deepEqual(gameResultForTeam(contest, 4854), { outcome: "W", firstScore: 86, secondScore: 79 });
  assert.deepEqual(gameResultForTeam(contest, 4848), { outcome: "L", firstScore: 86, secondScore: 79 });
  for (const id of [8, 5, 9999]) assert.equal(gameResultForTeam(contest, id).outcome, null);
  assert.equal(gameResultForTeam({ ...contest, winnerId: 8 }, 4854).outcome, null);
  assert.equal(gameResultForTeam({ ...contest, firstTeam: { name: "Renamed team", score: 86 } }, 4854).outcome, "W");
  assert.equal(gameResultForTeam({ ...contest, firstTeam: null }, 4854), null);
  assert.equal(gameResultForTeam({ ...contest, gameStatus: "unplayed" }, 4854), null);
});
