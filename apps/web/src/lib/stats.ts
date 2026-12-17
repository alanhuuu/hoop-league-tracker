/** The JSON contract shared by the leaderboard endpoint and Players page. */
export interface LeaderboardPlayer {
  playerId: number;
  playerName: string;
  teamName: string;
  gamesPlayed: number;
  // Ingestion uses snake_case keys. Older/incomplete snapshots may omit a stat.
  averages: Record<string, number | null | undefined> | null;
}

export type LeaderboardResponse = LeaderboardPlayer[];

export const averageColumns = [
  { key: "minutes", label: "MIN", name: "Minutes per game" },
  { key: "points", label: "PTS", name: "Points per game" },
  { key: "total_rebounds", label: "REB", name: "Rebounds per game" },
  { key: "assists", label: "AST", name: "Assists per game" },
  { key: "steals", label: "STL", name: "Steals per game" },
  { key: "blocks", label: "BLK", name: "Blocks per game" },
  { key: "turnovers", label: "TO", name: "Turnovers per game" },
  { key: "field_goal_percentage", label: "FG%", name: "Field goal percentage" },
  { key: "three_point_percentage", label: "3P%", name: "Three-point percentage" },
  { key: "free_throw_percentage", label: "FT%", name: "Free throw percentage" },
  { key: "efficiency_index", label: "EFF", name: "Efficiency per game" },
] as const;

export type AverageStatKey = (typeof averageColumns)[number]["key"];
export type LeaderboardSortKey = "playerName" | "teamName" | "gamesPlayed" | AverageStatKey;
export type SortDirection = "asc" | "desc";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseLeaderboardResponse(value: unknown): LeaderboardResponse {
  if (!Array.isArray(value)) throw new Error("Invalid leaderboard response.");

  const ids = new Set<number>();
  return value.map((row: unknown) => {
    if (
      !isRecord(row) ||
      typeof row.playerId !== "number" || !Number.isSafeInteger(row.playerId) || row.playerId <= 0 ||
      typeof row.playerName !== "string" || !row.playerName.trim() ||
      typeof row.teamName !== "string" ||
      typeof row.gamesPlayed !== "number" || !Number.isSafeInteger(row.gamesPlayed) || row.gamesPlayed < 0 ||
      !(row.averages === null || (isRecord(row.averages) && Object.values(row.averages).every(
        (stat) => stat === null || (typeof stat === "number" && Number.isFinite(stat)),
      )))
    ) {
      throw new Error("Invalid leaderboard player.");
    }
    if (ids.has(row.playerId)) throw new Error("Duplicate leaderboard player.");
    ids.add(row.playerId);

    return {
      playerId: row.playerId,
      playerName: row.playerName,
      teamName: row.teamName,
      gamesPlayed: row.gamesPlayed,
      averages: row.averages as LeaderboardPlayer["averages"],
    };
  });
}

export function normalizePlayerName(value: string): string {
  return value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj");
}

const nameCollator = new Intl.Collator("sr-Latn", { sensitivity: "base", numeric: true });

function sortValue(player: LeaderboardPlayer, key: LeaderboardSortKey): string | number | null {
  if (key === "playerName" || key === "teamName") return player[key].trim() || null;
  if (key === "gamesPlayed") return player.gamesPlayed;
  return player.averages?.[key] ?? null;
}

export function selectLeaderboardPlayers(
  players: LeaderboardResponse,
  search: string,
  team: string,
  sortKey: LeaderboardSortKey,
  direction: SortDirection,
): LeaderboardResponse {
  const query = normalizePlayerName(search);
  return players.filter((player) =>
    (!query || normalizePlayerName(player.playerName).includes(query)) &&
    (!team || player.teamName === team),
  ).sort((a, b) => {
    const first = sortValue(a, sortKey);
    const second = sortValue(b, sortKey);
    // Check missingness before reversing direction so missing values stay last.
    if (first === null && second !== null) return 1;
    if (second === null && first !== null) return -1;
    const comparison = typeof first === "number" && typeof second === "number"
      ? first - second
      : typeof first === "string" && typeof second === "string"
        ? nameCollator.compare(first, second)
        : 0;
    return (direction === "asc" ? comparison : -comparison) || a.playerId - b.playerId;
  });
}

const averageFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatAverage(value: number | null | undefined, key: AverageStatKey): string {
  if (value == null) return "—";
  return averageFormat.format(value) + (key.endsWith("_percentage") ? "%" : "");
}
