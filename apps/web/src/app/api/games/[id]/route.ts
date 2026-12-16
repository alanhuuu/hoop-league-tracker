import { and, eq, getTableColumns } from "@courtside/db";
import { playerGameStats, playerSeasonStats } from "@courtside/db/schema";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// Match the competition currently populated by the ingestion scheduler.
const LEAGUE_ID = 290;
const SEASON = "2026-27";

const {
  leagueId: _leagueId,
  season: _season,
  ...playerColumns
} = getTableColumns(playerGameStats);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const contestId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || contestId > 2147483647) {
    return Response.json({ error: "Invalid contest ID." }, { status: 400 });
  }

  try {
    const game = await getDb().transaction(
      async (tx) => {
        const game = await tx.query.games.findFirst({
          columns: { leagueId: false, season: false },
          where: (games, { and, eq }) =>
            and(
              eq(games.contestId, contestId),
              eq(games.leagueId, LEAGUE_ID),
              eq(games.season, SEASON),
            ),
        });

        if (!game) return null;

        const players = game.kssLiveId === null ? [] : await tx
          .select({
            ...playerColumns,
            playerName: playerSeasonStats.playerName,
            teamName: playerSeasonStats.teamName,
          })
          .from(playerGameStats)
          .leftJoin(playerSeasonStats, and(
            eq(playerSeasonStats.playerId, playerGameStats.playerId),
            eq(playerSeasonStats.leagueId, playerGameStats.leagueId),
            eq(playerSeasonStats.season, playerGameStats.season),
          ))
          .where(and(
            eq(playerGameStats.kssLiveId, game.kssLiveId),
            eq(playerGameStats.leagueId, LEAGUE_ID),
            eq(playerGameStats.season, SEASON),
          ))
          .orderBy(playerSeasonStats.teamName, playerGameStats.playerId);

        const playersByTeam = new Map<string | null, typeof players>();
        for (const player of players) {
          const team = playersByTeam.get(player.teamName) ?? [];
          team.push(player);
          playersByTeam.set(player.teamName, team);
        }

        return {
          ...game,
          playersByTeam: Array.from(playersByTeam, ([teamName, players]) => ({ teamName, players })),
        };
      },
      // Keep game details and player performances consistent during ingestion.
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );

    if (!game) {
      return Response.json({ error: "Game not found." }, { status: 404 });
    }

    return Response.json(game);
  } catch (error) {
    console.error(`Failed to load game ${contestId}:`, error);
    return Response.json({ error: "Failed to load game." }, { status: 500 });
  }
}
