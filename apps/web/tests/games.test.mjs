import assert from "node:assert/strict";
import test from "node:test";
import { addDays, finalScores, formatTipoff, formatWeek, gamesInWeek, monthDays, moveMonth, parseGamesResponse, scheduleDate, teamLogoPath, weekStart } from "../src/lib/games.ts";

function game(overrides = {}) {
  return { contestId: 18328, round: 1, time: "2026-10-31T13:00:00Z", firstTeamId: 4851, secondTeamId: 4854,
    firstTeamName: "Borac", secondTeamName: "BKK Radnički", gameStatus: "completed", winnerId: 4854,
    score: { id: 6898, first_team_q1: 16, first_team_q2: 13, first_team_q3: 17, first_team_q4: 15, first_team_overtime: null,
      second_team_q1: 13, second_team_q2: 26, second_team_q3: 17, second_team_q4: 21, second_team_overtime: null }, ...overrides };
}

test("schedule response preserves nullable names, scores and non-final statuses", () => {
  for (const gameStatus of ["unplayed", "unknown", "postponed", "future-status"]) {
    const row = game({ gameStatus, score: null, winnerId: null, firstTeamName: null });
    assert.deepEqual(parseGamesResponse([row]), [row]);
    assert.equal(finalScores(row), null);
  }
  assert.deepEqual(parseGamesResponse([]), []);
});

test("rejects malformed responses, duplicate IDs, scores and ambiguous timestamps", () => {
  assert.throws(() => parseGamesResponse({ error: "Unavailable" }));
  assert.throws(() => parseGamesResponse([game(), game()]));
  for (const patch of [{ time: "2026-10-31T13:00:00" }, { time: "invalid" }, { contestId: -1 }, { firstTeamId: 4854 },
    { firstTeamName: {} }, { gameStatus: null }, { score: { first_team_q1: "16" } }]) {
    assert.throws(() => parseGamesResponse([game(patch)]));
  }
});

test("final schedule scores include overtime and preserve zero", () => {
  const row = game();
  assert.deepEqual(finalScores(row), [61, 77]);
  row.score.first_team_overtime = 18;
  row.score.second_team_overtime = 1;
  assert.deepEqual(finalScores(row), [79, 78]);
  for (const key of Object.keys(row.score).filter((key) => key !== "id")) row.score[key] = 0;
  assert.deepEqual(finalScores(row), [0, 0]);
});

test("incomplete final scores stay unavailable instead of filling missing periods with zero", () => {
  const row = game();
  row.score.first_team_q1 = null;
  assert.equal(finalScores(parseGamesResponse([row])[0]), null);
  delete row.score.first_team_q1;
  assert.equal(finalScores(row), null);
  row.score.first_team_q1 = 16;
  delete row.score.first_team_overtime;
  assert.equal(finalScores(row), null);
  assert.equal(finalScores(game({ score: null })), null);
});

test("calendar grouping and time display use Serbia across midnight and DST", () => {
  assert.equal(scheduleDate("2026-12-16T23:30:00Z"), "2026-12-17");
  assert.equal(formatTipoff("2026-12-16T23:30:00Z"), "00:30");
  assert.equal(scheduleDate("2026-07-01T22:30:00Z"), "2026-07-02");
  assert.equal(formatTipoff("2026-07-01T22:30:00Z"), "00:30");
  assert.equal(addDays("2026-03-28", 1), "2026-03-29");
  assert.equal(addDays("2026-03-29", 1), "2026-03-30");
  assert.equal(weekStart("2027-01-03"), "2026-12-28");
});

test("month navigation clamps end dates and grids always start Monday", () => {
  assert.equal(moveMonth("2026-01-31", 1), "2026-02-28");
  assert.equal(moveMonth("2028-01-31", 1), "2028-02-29");
  assert.equal(moveMonth("2026-12-17", 1), "2027-01-17");
  const days = monthDays("2026-12-01");
  assert.equal(days.length, 42);
  assert.equal(days[0], "2026-11-30");
  assert.equal(days[41], "2027-01-10");
  assert.equal(formatWeek("2026-12-14"), "14–20 December 2026");
  assert.equal(formatWeek("2026-12-28"), "28 Dec 2026 – 3 Jan 2027");
});

test("week selection filters by team ID, groups locally and sorts by instant then contest ID", () => {
  const rows = [
    game({ contestId: 3, time: "2026-12-16T23:30:00Z" }),
    game({ contestId: 2, time: "2026-12-16T18:00:00Z", firstTeamName: "Same name" }),
    game({ contestId: 1, time: "2026-12-16T18:00:00Z" }),
    game({ contestId: 4, time: "2026-12-20T23:30:00Z" }),
    game({ contestId: 5, time: "2026-12-13T23:30:00Z", firstTeamId: 4847, secondTeamId: 4848, firstTeamName: "Same name" }),
  ];
  const grouped = gamesInWeek(rows, "2026-12-14", "4851");
  assert.deepEqual([...grouped.keys()], ["2026-12-16", "2026-12-17"]);
  assert.deepEqual(grouped.get("2026-12-16").map((game) => game.contestId), [1, 2]);
  assert.equal(rows[0].contestId, 3, "input order is preserved");
  assert.equal(gamesInWeek(rows, "2026-12-14", "9999").size, 0);
  assert.equal(gamesInWeek(rows, "2026-12-14").get("2026-12-14")[0].contestId, 5);
});

test("logo paths use schedule team IDs", () => {
  assert.equal(teamLogoPath(4851), "/team-logos/4851.png");
});
