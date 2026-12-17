import type { LeaderboardPlayer } from "./stats";
import { parsePlayerGames, type PlayerGame } from "./player-games.ts";

export type SeasonStatMode = "averages" | "totals";
export type SeasonStats = Record<string, number | null | undefined> | null;

export interface PlayerSeasonDetails extends LeaderboardPlayer {
  totals: SeasonStats;
  games: PlayerGame[];
}

export const featuredSeasonStats = [
  { key: "points", label: "Points" },
  { key: "efficiency_index", label: "Efficiency" },
  { key: "total_rebounds", label: "Rebounds" },
  { key: "assists", label: "Assists" },
] as const;

export const seasonOverviewStats = [
  { key: "minutes", label: "Minutes" },
] as const;

export const seasonShootingStats = [
  { label: "Field goals", made: "field_goals_made", attempted: "field_goals_attempted", percentage: "field_goal_percentage" },
  { label: "Two-pointers", made: "two_pointers_made", attempted: "two_pointers_attempted", percentage: "two_point_percentage" },
  { label: "Three-pointers", made: "three_pointers_made", attempted: "three_pointers_attempted", percentage: "three_point_percentage" },
  { label: "Free throws", made: "free_throws_made", attempted: "free_throws_attempted", percentage: "free_throw_percentage" },
] as const;

export const seasonStatGroups = [
  { id: "ball-handling", label: "Ball handling", description: "Turnovers", stats: [
    { key: "turnovers", label: "Turnovers" },
  ] },
  { id: "defense", label: "Defense", description: "Defensive contributions", stats: [
    { key: "steals", label: "Steals" },
    { key: "blocks", label: "Blocks" },
    { key: "blocks_received", label: "Shots blocked by opponents" },
  ] },
  { id: "rebounding", label: "Rebounding", description: "Rebounding numbers", stats: [
    { key: "total_rebounds", label: "Total rebounds" },
    { key: "offensive_rebounds", label: "Offensive rebounds" },
    { key: "defensive_rebounds", label: "Defensive rebounds" },
  ] },
  { id: "fouls", label: "Fouls", description: "Fouls committed and drawn", stats: [
    { key: "fouls_committed", label: "Fouls committed" },
    { key: "fouls_drawn", label: "Fouls drawn" },
  ] },
] as const;

function parseStats(value: unknown, mode: SeasonStatMode): SeasonStats {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid season statistics.");
  for (const [key, stat] of Object.entries(value)) {
    if (stat === null) continue;
    if (typeof stat !== "number" || !Number.isFinite(stat)) throw new Error("Invalid season statistic.");
    if (key.endsWith("_percentage")) {
      if (stat < 0 || stat > 100) throw new Error("Invalid shooting percentage.");
    } else {
      if (stat < 0 && key !== "efficiency_index") throw new Error("Invalid negative statistic.");
      if (mode === "totals" && !Number.isSafeInteger(stat)) throw new Error("Invalid season total.");
    }
  }
  return value as NonNullable<SeasonStats>;
}

/** Retain the summary and game history from the same player snapshot. */
export function parsePlayerSeasonResponse(value: unknown, expectedPlayerId: number): PlayerSeasonDetails {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid player response.");
  const player = value as Record<string, unknown>;
  if (player.playerId !== expectedPlayerId || !Number.isSafeInteger(player.playerId) || expectedPlayerId <= 0 ||
      typeof player.playerName !== "string" || !player.playerName.trim() ||
      typeof player.teamName !== "string" || typeof player.gamesPlayed !== "number" ||
      !Number.isSafeInteger(player.gamesPlayed) || player.gamesPlayed < 0) {
    throw new Error("Invalid season player.");
  }
  return {
    playerId: expectedPlayerId,
    playerName: player.playerName,
    teamName: player.teamName,
    gamesPlayed: player.gamesPlayed,
    totals: parseStats(player.totals, "totals"),
    averages: parseStats(player.averages, "averages"),
    games: parsePlayerGames(player.games),
  };
}

const decimalFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const totalFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });

export function formatSeasonStat(value: number | null | undefined, key: string, mode: SeasonStatMode): string {
  if (value == null) return "—";
  if (key.endsWith("_percentage")) return `${decimalFormat.format(value)}%`;
  return (mode === "averages" ? decimalFormat : totalFormat).format(value);
}
