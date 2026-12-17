import { readFileSync } from "node:fs";

// Read the original saved KSS cells independently of the application parser.
export function kssGameFixture() {
  const html = readFileSync(new URL("../../../ingestion/tests/fixtures/kss_player_15.html", import.meta.url), "utf8");
  const tbody = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)[1];
  return [...tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) => {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) => cell.replace(/<[^>]*>/g, "").trim());
    const stats = { efficiencyIndex: Number(cells[1]), points: Number(cells[2]), assists: Number(cells[13]), minutes: Number(cells[16]) };
    for (const [index, made, attempted, percentage] of [
      [3, "freeThrowsMade", "freeThrowsAttempted", "freeThrowPercentage"],
      [5, "twoPointersMade", "twoPointersAttempted", "twoPointPercentage"],
      [7, "threePointersMade", "threePointersAttempted", "threePointPercentage"],
      [9, "fieldGoalsMade", "fieldGoalsAttempted", "fieldGoalPercentage"],
    ]) {
      [stats[made], stats[attempted]] = cells[index].split("/").map(Number);
      stats[percentage] = Number(cells[index + 1].replace("%", ""));
    }
    for (const [index, first, second] of [
      [11, "offensiveRebounds", "defensiveRebounds"], [12, "steals", "turnovers"],
      [14, "blocks", "blocksReceived"], [15, "foulsCommitted", "foulsDrawn"],
    ]) [stats[first], stats[second]] = cells[index].split("/").map(Number);
    stats.totalRebounds = stats.offensiveRebounds + stats.defensiveRebounds;
    return { kssLiveId: Number(row.match(/box\.php\?id=(\d+)/)[1]), matchup: cells[0], time: null, result: null, ...stats };
  });
}
