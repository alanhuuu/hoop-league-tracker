import { and, desc, eq, getTableColumns, sql } from "@courtside/db";
import { games as schedule, playerGameStats } from "@courtside/db/schema";
import { getDb } from "@/lib/db";
import { gameResultForTeam } from "@/lib/player-games";

export const dynamic = "force-dynamic";

// Match the competition currently populated by the ingestion scheduler.
const LEAGUE_ID = 290;
const SEASON = "2026-27";

const {
  playerId: _playerId,
  leagueId: _leagueId,
  season: _season,
  ...gameStatColumns
} = getTableColumns(playerGameStats);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const playerId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || playerId > 2147483647) {
    return Response.json({ error: "Invalid player ID." }, { status: 400 });
  }

  try {
    const player = await getDb().transaction(
      async (tx) => {
        const seasonStats = await tx.query.playerSeasonStats.findFirst({
          columns: { leagueId: false, season: false },
          where: (players, { and, eq }) =>
            and(
              eq(players.playerId, playerId),
              eq(players.leagueId, LEAGUE_ID),
              eq(players.season, SEASON),
            ),
        });

        if (!seasonStats) return null;

        const games = await tx
          .select({ ...gameStatColumns, time: schedule.time,
            gameStatus: schedule.gameStatus, firstTeam: schedule.firstTeam, secondTeam: schedule.secondTeam,
            firstTeamId: schedule.firstTeamId, secondTeamId: schedule.secondTeamId, winnerId: schedule.winnerId,
          })
          .from(playerGameStats)
          .leftJoin(schedule, and(
            eq(schedule.kssLiveId, playerGameStats.kssLiveId),
            eq(schedule.leagueId, playerGameStats.leagueId),
            eq(schedule.season, playerGameStats.season),
          ))
          .where(
            and(
              eq(playerGameStats.playerId, playerId),
              eq(playerGameStats.leagueId, LEAGUE_ID),
              eq(playerGameStats.season, SEASON),
            ),
          )
          .orderBy(sql`${schedule.time} desc nulls last`, desc(playerGameStats.kssLiveId));

        return { ...seasonStats, games: games.map(({ gameStatus, firstTeam, secondTeam, firstTeamId, secondTeamId, winnerId, ...performance }) => ({
          ...performance,
          result: gameResultForTeam({ gameStatus, firstTeam, secondTeam, firstTeamId, secondTeamId, winnerId }, seasonStats.teamName),
        })) };
      },
      // Keep the summary and game history consistent during ingestion refreshes.
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );

    if (!player) {
      return Response.json({ error: "Player not found." }, { status: 404 });
    }

    return Response.json(player);
  } catch (error) {
    console.error(`Failed to load player ${playerId}:`, error);
    return Response.json({ error: "Failed to load player." }, { status: 500 });
  }
}
