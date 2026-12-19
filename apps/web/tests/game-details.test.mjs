import assert from "node:assert/strict";
import test from "node:test";
import { calendarDayValue, contestIdValue, scheduleHref, scheduleQuery } from "../src/lib/game-navigation.ts";
import { comparisonStats, gamePeriods, gameRosters, gameStat, matchupScores, parseGameDetailsResponse, teamComparisonValue } from "../src/lib/game-details.ts";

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

test("matchup totals prefer schedule scores and fall back to complete final box scores", () => {
  const teams = { firstTeam: { score: 80 }, secondTeam: { score: 70 } };
  assert.deepEqual(matchupScores(game(teams)), [80, 70]);
  const score = { first_team_q1: 20, first_team_q2: 20, first_team_q3: 20, first_team_q4: 20, first_team_overtime: 5,
    second_team_q1: 20, second_team_q2: 20, second_team_q3: 20, second_team_q4: 20, second_team_overtime: 10 };
  assert.deepEqual(matchupScores(game({ ...teams, score })), [85, 90]);
  for (const gameStatus of ["unplayed", "postponed", "unknown"]) assert.equal(matchupScores(game({ ...teams, gameStatus })), null);
  assert.equal(matchupScores(game({ firstTeam: { score: 80 }, secondTeam: { score: null } })), null);
});

test("comparisons retain zeroes, sum rebounds, and leave invalid or incomplete values unavailable", () => {
  const team = { totals: { offensive_rebounds: 6, defensive_rebounds: 20, field_goal_percentage: 48, assists: 0, turnovers: -1 } };
  assert.equal(teamComparisonValue(team, "rebounds"), 26);
  assert.equal(teamComparisonValue(team, "field_goal_percentage"), 48);
  assert.equal(teamComparisonValue(team, "assists"), 0);
  assert.equal(teamComparisonValue(team, "turnovers"), null);
  assert.equal(teamComparisonValue({ totals: { offensive_rebounds: 6 } }, "rebounds"), null);
  assert.equal(teamComparisonValue({ totals: { field_goal_percentage: 101 } }, "field_goal_percentage"), null);
  for (const stat of comparisonStats) assert.equal(teamComparisonValue(null, stat.key), null);
  for (const value of [null, undefined, "0", NaN, Infinity, 1.5, -1]) assert.equal(gameStat(value), null);
  assert.equal(gameStat(0), 0);
  assert.equal(gameStat(-4, true), -4);
});

test("quarter scores use available periods and combine overtime without manufacturing missing points", () => {
  const payload = game({ firstTeam: { first_quarter_points: 0, second_quarter_points: 20, overtime_points: 7 },
    secondTeam: { first_quarter_points: 10, overtime_points: 4 } });
  assert.deepEqual(gamePeriods(payload), [
    { label: "Q1", first: 0, second: 10 }, { label: "Q2", first: 20, second: null },
    { label: "Q3", first: null, second: null }, { label: "Q4", first: null, second: null },
    { label: "OT", first: 7, second: 4 },
  ]);
  assert.deepEqual(gamePeriods(game()), []);
  assert.deepEqual(gamePeriods({ ...payload, gameStatus: "unplayed" }), []);
  assert.equal(gamePeriods(game({ score: { first_team_q1: 0, first_team_overtime: 0, second_team_overtime: null } })).length, 4);
  assert.deepEqual(gamePeriods(game({ score: { first_team_overtime: 5, second_team_overtime: null } })).at(-1), { label: "OT", first: 5, second: 0 });
});

test("roster selectors follow matchup order, normalize full names, and preserve unmatched performances", () => {
  const home = { playerId: 1, points: 0 }, away = { playerId: 2, points: 12 }, unknown = { playerId: 3 };
  const rosters = gameRosters(game({ playersByTeam: [
    { teamName: " BKK RADNICKI ", players: [away] }, { teamName: "BORAC", players: [home] },
    { teamName: null, players: [unknown] },
  ] }));
  assert.deepEqual(rosters, [
    { key: "home", name: "Borac", players: [home] }, { key: "away", name: "BKK Radnički", players: [away] },
    { key: "reported-2", name: "Team unavailable", players: [unknown] },
  ]);
  const ambiguous = gameRosters(game({ firstTeam: { name: "Shared" }, secondTeam: { name: "Shared" },
    playersByTeam: [{ teamName: "Shared", players: [home] }] }));
  assert.deepEqual(ambiguous.map(({ players }) => players.length), [0, 0, 1]);
  assert.equal(gameRosters(game())[0].players.length, 0);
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
