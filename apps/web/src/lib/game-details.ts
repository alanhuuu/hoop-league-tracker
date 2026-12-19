import { finalScores, parseGamesResponse, type ScheduleGame } from "./games.ts";

type JsonRecord = Record<string, unknown>;
export type GameDetails = ScheduleGame & {
  firstTeam: JsonRecord | null;
  secondTeam: JsonRecord | null;
  playersByTeam: { teamName: string | null; players: JsonRecord[] }[];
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
        !record(group) || !(group.teamName === null || typeof group.teamName === "string") ||
        !Array.isArray(group.players) || !group.players.every(record))) {
    throw new Error("Invalid game details.");
  }
  // Team totals use snake_case; KSS player statistics use camelCase.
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

const normalizeTeam = (value: unknown) => typeof value === "string"
  ? value.trim().toLocaleLowerCase("sr-Latn").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj").replace(/\s+/g, " ") : "";

/** Match full reported names only. Preserve unmatched groups without guessing a side. */
export function gameRosters(game: GameDetails) {
  const sides = [
    { key: "home", name: game.firstTeamName?.trim() || "Home team", aliases: [game.firstTeamName, game.firstTeam?.name] },
    { key: "away", name: game.secondTeamName?.trim() || "Away team", aliases: [game.secondTeamName, game.secondTeam?.name] },
  ];
  const matched = new Set<number>();
  const rosters = sides.map((side, sideIndex) => {
    const players = game.playersByTeam.flatMap((group, index) => {
      const name = normalizeTeam(group.teamName);
      const matches = sides.map((candidate) => !!name && candidate.aliases.some((alias) => normalizeTeam(alias) === name));
      if (!matches[sideIndex] || matches.filter(Boolean).length !== 1) return [];
      matched.add(index);
      return group.players;
    });
    return { key: side.key, name: side.name, players };
  });
  game.playersByTeam.forEach((group, index) => {
    if (!matched.has(index) && group.players.length) rosters.push({ key: `reported-${index}`, name: group.teamName?.trim() || "Team unavailable", players: group.players });
  });
  return rosters;
}
