/** Game statistics use the API's camelCase fields, unlike season summaries. */
export const gameStats = [
  { key: "minutes", label: "MIN", name: "Minutes" },
  { key: "points", label: "PTS", name: "Points" },
  { key: "totalRebounds", label: "REB", name: "Total rebounds" },
  { key: "assists", label: "AST", name: "Assists" },
  { key: "steals", label: "STL", name: "Steals" },
  { key: "blocks", label: "BLK", name: "Blocks" },
  { key: "turnovers", label: "TO", name: "Turnovers" },
  { key: "fieldGoalsMade", label: "FGM", name: "Field goals made" },
  { key: "fieldGoalsAttempted", label: "FGA", name: "Field goals attempted" },
  { key: "fieldGoalPercentage", label: "FG%", name: "Field goal percentage" },
  { key: "efficiencyIndex", label: "EFF", name: "Efficiency" },
  { key: "twoPointersMade", label: "2PM", name: "Two-pointers made" },
  { key: "twoPointersAttempted", label: "2PA", name: "Two-pointers attempted" },
  { key: "twoPointPercentage", label: "2P%", name: "Two-point percentage" },
  { key: "threePointersMade", label: "3PM", name: "Three-pointers made" },
  { key: "threePointersAttempted", label: "3PA", name: "Three-pointers attempted" },
  { key: "threePointPercentage", label: "3P%", name: "Three-point percentage" },
  { key: "freeThrowsMade", label: "FTM", name: "Free throws made" },
  { key: "freeThrowsAttempted", label: "FTA", name: "Free throws attempted" },
  { key: "freeThrowPercentage", label: "FT%", name: "Free throw percentage" },
  { key: "offensiveRebounds", label: "OREB", name: "Offensive rebounds" },
  { key: "defensiveRebounds", label: "DREB", name: "Defensive rebounds" },
  { key: "blocksReceived", label: "BA", name: "Shots blocked by opponents" },
  { key: "foulsCommitted", label: "PF", name: "Fouls committed" },
  { key: "foulsDrawn", label: "FD", name: "Fouls drawn" },
] as const;

export type GameStatKey = (typeof gameStats)[number]["key"];
export type GameSortKey = "time" | "matchup" | GameStatKey;
export type GameResult = { outcome: "W" | "L" | null; firstScore: number; secondScore: number };
export type PlayerGame = {
  kssLiveId: number;
  matchup: string;
  time: string | null;
  result: GameResult | null;
} & Record<GameStatKey, number | null>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePlayerGames(value: unknown): PlayerGame[] {
  if (!Array.isArray(value)) throw new Error("Invalid game history.");
  const ids = new Set<number>();
  return value.map((row: unknown) => {
    if (!record(row) || typeof row.kssLiveId !== "number" || !Number.isSafeInteger(row.kssLiveId) || row.kssLiveId <= 0 ||
        ids.has(row.kssLiveId) || typeof row.matchup !== "string" || !row.matchup.trim() ||
        !(row.time === null || (typeof row.time === "string" && /^\d{4}-\d{2}-\d{2}T/.test(row.time) && Number.isFinite(Date.parse(row.time))))) {
      throw new Error("Invalid game history row.");
    }
    ids.add(row.kssLiveId);
    const stats = {} as Record<GameStatKey, number | null>;
    for (const { key } of gameStats) {
      const stat = row[key];
      if (stat == null) { stats[key] = null; continue; }
      if (typeof stat !== "number" || !Number.isFinite(stat) ||
          (key.endsWith("Percentage") ? stat < 0 || stat > 100 : !Number.isSafeInteger(stat) || (key !== "efficiencyIndex" && stat < 0))) {
        throw new Error("Invalid game statistic.");
      }
      stats[key] = stat;
    }
    let result: GameResult | null = null;
    if (row.result != null) {
      const item = row.result;
      if (!record(item) || !["W", "L", null].includes(item.outcome as string | null) ||
          typeof item.firstScore !== "number" || !Number.isSafeInteger(item.firstScore) || item.firstScore < 0 ||
          typeof item.secondScore !== "number" || !Number.isSafeInteger(item.secondScore) || item.secondScore < 0) {
        throw new Error("Invalid game result.");
      }
      result = { outcome: item.outcome as GameResult["outcome"], firstScore: item.firstScore, secondScore: item.secondScore };
    }
    return { kssLiveId: row.kssLiveId, matchup: row.matchup, time: row.time as string | null, result, ...stats };
  });
}

export function sortPlayerGames(games: PlayerGame[], key: GameSortKey, direction: "asc" | "desc"): PlayerGame[] {
  return [...games].sort((a, b) => {
    const first = key === "time" ? (a.time === null ? null : Date.parse(a.time)) : a[key];
    const second = key === "time" ? (b.time === null ? null : Date.parse(b.time)) : b[key];
    if (first === null && second !== null) return 1;
    if (second === null && first !== null) return -1;
    const comparison = typeof first === "number" && typeof second === "number" ? first - second
      : typeof first === "string" && typeof second === "string" ? first.localeCompare(second, "sr-Latn") : 0;
    return (direction === "asc" ? comparison : -comparison) || b.kssLiveId - a.kssLiveId;
  });
}

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "2-digit", year: "numeric", timeZone: "Europe/Belgrade" });
export function formatGameDate(time: string | null): string {
  return time === null ? "—" : dateFormat.format(new Date(time));
}

export function formatGameStat(value: number | null, key: GameStatKey): string {
  if (value === null) return "—";
  return key.endsWith("Percentage") ? `${value}%` : String(value);
}

/** Match full team names only; abbreviations and partial names are ambiguous. */
export function gameResultForTeam(game: {
  gameStatus: string | null; firstTeam: unknown; secondTeam: unknown;
  firstTeamId: number | null; secondTeamId: number | null; winnerId: number | null;
}, teamName: string): GameResult | null {
  const first = game.firstTeam, second = game.secondTeam;
  if (game.gameStatus !== "completed" || !record(first) || !record(second) ||
      typeof first.score !== "number" || !Number.isSafeInteger(first.score) || first.score < 0 ||
      typeof second.score !== "number" || !Number.isSafeInteger(second.score) || second.score < 0) return null;
  const normalize = (value: unknown) => typeof value === "string"
    ? value.trim().toLocaleLowerCase("sr-Latn").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj").replace(/\s+/g, " ") : "";
  const team = normalize(teamName);
  const isFirst = !!team && team === normalize(first.name);
  const isSecond = !!team && team === normalize(second.name);
  const teamId = isFirst !== isSecond ? (isFirst ? game.firstTeamId : game.secondTeamId) : null;
  const validWinner = game.winnerId !== null && (game.winnerId === game.firstTeamId || game.winnerId === game.secondTeamId);
  return {
    outcome: teamId !== null && validWinner ? (teamId === game.winnerId ? "W" : "L") : null,
    firstScore: first.score, secondScore: second.score,
  };
}
