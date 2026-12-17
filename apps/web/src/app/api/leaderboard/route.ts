import { getDb } from "@/lib/db";
import { parseLeaderboardResponse } from "@/lib/stats";

export const dynamic = "force-dynamic";

// Match the competition currently populated by the ingestion scheduler.
const LEAGUE_ID = 290;
const SEASON = "2026-27";

export async function GET() {
  try {
    const players = await getDb().query.playerSeasonStats.findMany({
      columns: {
        playerId: true,
        playerName: true,
        teamName: true,
        gamesPlayed: true,
        averages: true,
      },
      where: (players, { and, eq }) =>
        and(eq(players.leagueId, LEAGUE_ID), eq(players.season, SEASON)),
      orderBy: (players, { asc, sql }) => [
        sql`(${players.averages}->>'points')::numeric desc nulls last`,
        asc(players.playerId),
      ],
    });

    return Response.json(parseLeaderboardResponse(players));
  } catch (error) {
    console.error("Failed to load player leaderboard:", error);
    return Response.json({ error: "Failed to load leaderboard." }, { status: 500 });
  }
}
