import { and, eq, getTableColumns } from "@courtside/db";
import { playerGameStats } from "@courtside/db/schema";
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

        const players = await tx
          .select(playerColumns)
          .from(playerGameStats)
          .where(and(
            eq(playerGameStats.contestId, game.contestId),
            eq(playerGameStats.leagueId, LEAGUE_ID),
            eq(playerGameStats.season, SEASON),
          ))
          .orderBy(playerGameStats.teamId, playerGameStats.playerId);

        const playersByTeam = new Map<number, { teamId: number; teamName: string; players: typeof players }>();
        for (const player of players) {
          const team = playersByTeam.get(player.teamId) ?? { teamId: player.teamId, teamName: player.teamName, players: [] };
          team.players.push(player);
          playersByTeam.set(player.teamId, team);
        }

        return {
          ...game,
          playersByTeam: Array.from(playersByTeam.values()),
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
