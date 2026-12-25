import { readFileSync } from "node:fs";

const raw = JSON.parse(readFileSync(new URL("../../../ingestion/tests/fixtures/dscore_statistics_18328.json", import.meta.url), "utf8"));
const fields = {
  minutes: "min", points: "po", efficiencyIndex: "ind", assists: "as", steals: "os", turnovers: "iz",
  offensiveRebounds: "skn", defensiveRebounds: "sko", blocks: "bl", blocksReceived: "bln", foulsCommitted: "lg", foulsDrawn: "lgn",
  freeThrowsMade: "1pu", freeThrowsAttempted: "1pp", freeThrowPercentage: "1p%",
  twoPointersMade: "2pu", twoPointersAttempted: "2pp", twoPointPercentage: "2p%",
  threePointersMade: "3pu", threePointersAttempted: "3pp", threePointPercentage: "3p%",
  fieldGoalsMade: "23pu", fieldGoalsAttempted: "23pp", fieldGoalPercentage: "23p%",
};

// Read saved DScore values independently of the Python ingestion parser.
export function dscorePlayerRows() {
  return [...raw.boxscore.d_igraci, ...raw.boxscore.g_igraci].map((row) => ({
    playerId: Number(row.igrac_id),
    ...Object.fromEntries(Object.entries(fields).map(([key, alias]) => [key, Number(row[alias].replace("%", ""))])),
    totalRebounds: Number(row.skn) + Number(row.sko),
  }));
}

// Six synthetic history entries use real stat lines to exercise charting and sorting.
export function dscoreGameFixture() {
  return dscorePlayerRows().slice(0, 6).map(({ playerId, ...stats }, index) => ({
    contestId: raw.id + index, matchup: `${raw.first_team.name} – ${raw.second_team.name}`,
    time: null, result: null, ...stats,
  }));
}
