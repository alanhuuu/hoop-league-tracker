import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// Match the competition currently populated by the ingestion scheduler.
const LEAGUE_ID = 290;
const SEASON = "2026-27";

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

        const games = await tx.query.playerGameStats.findMany({
          columns: { playerId: false, leagueId: false, season: false },
          where: (games, { and, eq }) =>
            and(
              eq(games.playerId, playerId),
              eq(games.leagueId, LEAGUE_ID),
              eq(games.season, SEASON),
            ),
          orderBy: (games, { asc }) => [asc(games.kssLiveId)],
        });

        return { ...seasonStats, games };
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
