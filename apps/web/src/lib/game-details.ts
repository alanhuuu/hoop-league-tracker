import { parseGamesResponse, type ScheduleGame } from "./games.ts";

type JsonRecord = Record<string, unknown>;
export type GameDetails = ScheduleGame & {
  firstTeam: JsonRecord | null;
  secondTeam: JsonRecord | null;
  playersByTeam: { teamName: string | null; players: JsonRecord[] }[];
};

function record(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check identity and the response envelope; detailed stat rendering is deferred. */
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
  // Retain the endpoint's remaining fields for the temporary data preview.
  return { ...value, ...game } as GameDetails;
}
