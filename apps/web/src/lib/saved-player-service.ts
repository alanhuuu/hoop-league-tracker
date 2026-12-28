import { and, eq, type Database } from "@courtside/db";
import { playerSeasonStats, savedPlayers } from "@courtside/db/schema";
import { SAVED_PLAYERS_LEAGUE, SAVED_PLAYERS_SEASON } from "./saved-players.ts";

function savedScope(userId: string) {
  return and(eq(savedPlayers.userId, userId), eq(savedPlayers.leagueId, SAVED_PLAYERS_LEAGUE), eq(savedPlayers.season, SAVED_PLAYERS_SEASON));
}

export async function listSavedPlayers(db: Database, userId: string) {
  const rows = await db.select({ playerId: savedPlayers.playerId }).from(savedPlayers).where(savedScope(userId));
  return rows.map(({ playerId }) => playerId);
}

export async function savePlayer(db: Database, userId: string, playerId: number) {
  const player = await db.query.playerSeasonStats.findFirst({
    columns: { playerId: true },
    where: and(eq(playerSeasonStats.playerId, playerId), eq(playerSeasonStats.leagueId, SAVED_PLAYERS_LEAGUE), eq(playerSeasonStats.season, SAVED_PLAYERS_SEASON)),
  });
  if (!player) return false;
  await db.insert(savedPlayers).values({ userId, playerId, leagueId: SAVED_PLAYERS_LEAGUE, season: SAVED_PLAYERS_SEASON }).onConflictDoNothing();
  return true;
}

export async function removeSavedPlayer(db: Database, userId: string, playerId: number) {
  await db.delete(savedPlayers).where(and(savedScope(userId), eq(savedPlayers.playerId, playerId)));
}
