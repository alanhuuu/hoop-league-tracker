import assert from "node:assert/strict";
import test from "node:test";
import {
  formatSeasonStat,
  featuredSeasonStats,
  parsePlayerSeasonResponse,
  seasonOverviewStats,
  seasonShootingStats,
  seasonStatGroups,
} from "../src/lib/player-season.ts";

function response(overrides = {}) {
  return {
    playerId: 15, playerName: "Avdalovic Marko", teamName: "MEGA SUPER", gamesPlayed: 6,
    totals: { points: 108, efficiency_index: 167, field_goals_made: 44, field_goals_attempted: 67, field_goal_percentage: 66 },
    averages: { points: 18, efficiency_index: 27.8, field_goals_made: 7.3, field_goals_attempted: 11.2, field_goal_percentage: 66 },
    games: [], ...overrides,
  };
}

test("season parsing preserves published totals and shooting rates independently of rounded averages", () => {
  const raw = response();
  const details = parsePlayerSeasonResponse(raw, 15);
  assert.equal(details.totals.efficiency_index, 167);
  assert.notEqual(details.totals.efficiency_index, details.averages.efficiency_index * details.gamesPlayed);
  assert.equal(details.totals.field_goal_percentage, 66);
  assert.equal(details.averages.field_goal_percentage, 66);
  assert.deepEqual(details.totals, raw.totals);
  assert.deepEqual(details.averages, raw.averages);
  assert.deepEqual(details.games, raw.games);
});

test("incomplete season responses preserve missing values, zero games, zeroes and signed efficiency", () => {
  const details = parsePlayerSeasonResponse(response({ gamesPlayed: 0, teamName: "", totals: null, averages: { points: 0, assists: null, efficiency_index: -2.5 } }), 15);
  assert.equal(details.gamesPlayed, 0);
  assert.equal(details.totals, null);
  assert.equal(details.averages.points, 0);
  assert.equal(details.averages.assists, null);
  assert.equal(details.averages.minutes, undefined);
  assert.equal(details.averages.efficiency_index, -2.5);
  assert.equal(parsePlayerSeasonResponse(response({ totals: undefined, averages: undefined }), 15).totals, null);
});

test("season formatting uses integer totals, decimal averages and the stored percentage scale", () => {
  assert.equal(formatSeasonStat(1234, "points", "totals"), "1,234");
  assert.equal(formatSeasonStat(18, "points", "averages"), "18.0");
  assert.equal(formatSeasonStat(0, "points", "totals"), "0");
  assert.equal(formatSeasonStat(0, "points", "averages"), "0.0");
  for (const mode of ["totals", "averages"]) {
    assert.equal(formatSeasonStat(46.7, "field_goal_percentage", mode), "46.7%");
    assert.equal(formatSeasonStat(0, "three_point_percentage", mode), "0.0%");
    assert.equal(formatSeasonStat(null, "assists", mode), "—");
    assert.equal(formatSeasonStat(undefined, "assists", mode), "—");
  }
  assert.equal(formatSeasonStat(-15, "efficiency_index", "totals"), "-15");
  assert.equal(formatSeasonStat(-2.5, "efficiency_index", "averages"), "-2.5");
});

test("invalid identities and malformed statistics fail before values can be shown", () => {
  for (const invalid of [
    null, [], {}, response({ playerId: 16 }), response({ playerName: " " }),
    response({ gamesPlayed: -1 }), response({ gamesPlayed: 1.5 }),
    response({ teamName: null }), response({ totals: [] }), response({ averages: "invalid" }),
    response({ totals: { points: 3.5 } }), response({ totals: { points: "108" } }),
    response({ averages: { points: Infinity } }), response({ averages: { assists: -1 } }),
    response({ totals: { field_goal_percentage: 101 } }), response({ averages: { free_throw_percentage: -1 } }),
  ]) assert.throws(() => parsePlayerSeasonResponse(invalid, 15));
});

test("the overview and grouped sections cover all 25 published statistics", () => {
  const keys = [
    ...featuredSeasonStats.map(({ key }) => key),
    ...seasonOverviewStats.map(({ key }) => key),
    ...seasonShootingStats.flatMap(({ made, attempted, percentage }) => [made, attempted, percentage]),
    ...seasonStatGroups.flatMap(({ stats }) => stats.map(({ key }) => key)),
  ];
  assert.equal(keys.length, 26); // Total rebounds appears in the overview and its breakdown.
  assert.equal(new Set(keys).size, 25);
  for (const key of ["two_pointers_attempted", "offensive_rebounds", "defensive_rebounds", "blocks_received", "fouls_committed", "fouls_drawn"]) assert.ok(keys.includes(key));
});
