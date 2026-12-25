import { finalScores, parseGamesResponse, type ScheduleGame } from "./games.ts";

type JsonRecord = Record<string, unknown>;
export type GameDetails = ScheduleGame & {
  firstTeam: JsonRecord | null;
  secondTeam: JsonRecord | null;
  playersByTeam: { teamName: string; teamId: number; players: JsonRecord[] }[];
};

function record(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check identity and the response envelope before reading individual statistics. */
export function parseGameDetailsResponse(value: unknown, contestId: number): GameDetails {
  const [game] = parseGamesResponse([value]);
  if (!record(value) || game.contestId !== contestId ||
      !(value.firstTeam === null || record(value.firstTeam)) ||
      !(value.secondTeam === null || record(value.secondTeam)) ||
      !Array.isArray(value.playersByTeam) || value.playersByTeam.some((group: unknown) =>
        !record(group) || typeof group.teamName !== "string" ||
        (group.teamId !== game.firstTeamId && group.teamId !== game.secondTeamId) ||
        !Array.isArray(group.players) || !group.players.every(record))) {
    throw new Error("Invalid game details.");
  }
  // Team totals use snake_case; player statistics use camelCase.
  return { ...value, ...game } as GameDetails;
}

/** Missing and invalid statistics must not become zeroes in the interface. */
export function gameStat(value: unknown, signed = false): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && (signed || value >= 0) ? value : null;
}

export function matchupScores(game: GameDetails): [number, number] | null {
  const scores = finalScores(game);
  if (scores || game.gameStatus !== "completed") return scores;
  const first = gameStat(game.firstTeam?.score), second = gameStat(game.secondTeam?.score);
  return first === null || second === null ? null : [first, second];
}

export const comparisonStats = [
  { key: "field_goal_percentage", label: "Field goal %", percentage: true },
  { key: "rebounds", label: "Rebounds", percentage: false },
  { key: "assists", label: "Assists", percentage: false },
  { key: "steals", label: "Steals", percentage: false },
  { key: "turnovers", label: "Turnovers", percentage: false },
] as const;

export function teamComparisonValue(team: JsonRecord | null, key: string): number | null {
  if (!team || !record(team.totals)) return null;
  if (key === "rebounds") {
    const offensive = gameStat(team.totals.offensive_rebounds), defensive = gameStat(team.totals.defensive_rebounds);
    return offensive === null || defensive === null ? null : gameStat(offensive + defensive);
  }
  const value = gameStat(team.totals[key]);
  return key.endsWith("percentage") && value !== null && value > 100 ? null : value;
}

export function gamePeriods(game: GameDetails): { label: string; first: number | null; second: number | null }[] {
  if (game.gameStatus !== "completed") return [];
  const fields = ["first_quarter_points", "second_quarter_points", "third_quarter_points", "fourth_quarter_points"];
  const periods = fields.map((field, index) => ({
    label: `Q${index + 1}`,
    first: gameStat(game.score?.[`first_team_q${index + 1}` as keyof NonNullable<GameDetails["score"]>]) ?? gameStat(game.firstTeam?.[field]),
    second: gameStat(game.score?.[`second_team_q${index + 1}` as keyof NonNullable<GameDetails["score"]>]) ?? gameStat(game.secondTeam?.[field]),
  }));
  // In schedule scores, explicit null overtime means zero; omitted means unavailable.
  const overtime = (scheduled: unknown, boxScore: unknown) => scheduled === null ? 0 : gameStat(scheduled) ?? gameStat(boxScore);
  const first = overtime(game.score?.first_team_overtime, game.firstTeam?.overtime_points);
  const second = overtime(game.score?.second_team_overtime, game.secondTeam?.overtime_points);
  if ((first ?? 0) > 0 || (second ?? 0) > 0) periods.push({ label: "OT", first, second });
  return periods.some((period) => period.first !== null || period.second !== null) ? periods : [];
}

/** Team membership comes from the game roster, independently of names or KSS. */
export function gameRosters(game: GameDetails) {
  return [
    { key: "home", name: game.firstTeamName?.trim() || "Home team", teamId: game.firstTeamId },
    { key: "away", name: game.secondTeamName?.trim() || "Away team", teamId: game.secondTeamId },
  ].map(({ key, name, teamId }) => ({
    key, name, players: game.playersByTeam.filter((group) => group.teamId === teamId).flatMap((group) => group.players),
  }));
}
