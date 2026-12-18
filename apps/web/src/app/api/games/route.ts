import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// Match the competition currently populated by the ingestion scheduler.
const LEAGUE_ID = 290;
const SEASON = "2026-27";

export async function GET() {
  try {
    const games = await getDb().query.games.findMany({
      columns: {
        contestId: true,
        round: true,
        time: true,
        firstTeamId: true,
        secondTeamId: true,
        firstTeamName: true,
        secondTeamName: true,
        gameStatus: true,
        score: true,
        winnerId: true,
      },
      where: (games, { and, eq }) =>
        and(eq(games.leagueId, LEAGUE_ID), eq(games.season, SEASON)),
      orderBy: (games, { asc }) => [asc(games.time), asc(games.contestId)],
    });

    return Response.json(games);
  } catch (error) {
    console.error("Failed to load games:", error);
    return Response.json({ error: "Failed to load games." }, { status: 500 });
  }
}
