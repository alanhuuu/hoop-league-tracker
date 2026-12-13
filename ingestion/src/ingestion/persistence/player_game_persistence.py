"""Persist KSS player game history using a caller-owned transaction."""

from psycopg import Connection
from psycopg.rows import tuple_row

from ingestion.models import PlayerSeasonStats


def upsert_player_game_stats(conn: Connection, player: PlayerSeasonStats) -> None:
    """Batch-upsert a player's game rows with context from their season snapshot.

    Persist the schedule first. Every KSS game ID must exist in games.kss_live_id;
    missing games raise ValueError before any player rows are written. All input
    rows are retained, including zero-minute and all-zero performances.
    This function does not commit, roll back, close the connection, or write the
    season summary. Database errors propagate to the caller.
    """
    if not player.games:
        return

    game_ids = {game.kss_live_id for game in player.games}
    with conn.cursor(row_factory=tuple_row) as cursor:
        cursor.execute(
            "SELECT kss_live_id FROM games WHERE kss_live_id = ANY(%s)",
            (list(game_ids),),
        )
        missing = game_ids - {row[0] for row in cursor.fetchall()}
        if missing:
            raise ValueError(f"No schedule games found for KSS IDs: {sorted(missing)}")

        cursor.executemany(
            """
            INSERT INTO player_game_stats (
                player_id, league_id, season, kss_live_id, matchup,
                minutes, points, efficiency_index,
                free_throws_made, free_throws_attempted, free_throw_percentage,
                two_pointers_made, two_pointers_attempted, two_point_percentage,
                three_pointers_made, three_pointers_attempted, three_point_percentage,
                field_goals_made, field_goals_attempted, field_goal_percentage,
                offensive_rebounds, defensive_rebounds, total_rebounds,
                steals, turnovers, assists, blocks, blocks_received,
                fouls_committed, fouls_drawn
            ) VALUES (
                %(player_id)s, %(league_id)s, %(season)s, %(kss_live_id)s, %(matchup)s,
                %(minutes)s, %(points)s, %(efficiency_index)s,
                %(free_throws_made)s, %(free_throws_attempted)s, %(free_throw_percentage)s,
                %(two_pointers_made)s, %(two_pointers_attempted)s, %(two_point_percentage)s,
                %(three_pointers_made)s, %(three_pointers_attempted)s, %(three_point_percentage)s,
                %(field_goals_made)s, %(field_goals_attempted)s, %(field_goal_percentage)s,
                %(offensive_rebounds)s, %(defensive_rebounds)s, %(total_rebounds)s,
                %(steals)s, %(turnovers)s, %(assists)s, %(blocks)s, %(blocks_received)s,
                %(fouls_committed)s, %(fouls_drawn)s
            )
            ON CONFLICT (player_id, league_id, season, kss_live_id) DO UPDATE SET
                matchup = EXCLUDED.matchup,
                minutes = EXCLUDED.minutes,
                points = EXCLUDED.points,
                efficiency_index = EXCLUDED.efficiency_index,
                free_throws_made = EXCLUDED.free_throws_made,
                free_throws_attempted = EXCLUDED.free_throws_attempted,
                free_throw_percentage = EXCLUDED.free_throw_percentage,
                two_pointers_made = EXCLUDED.two_pointers_made,
                two_pointers_attempted = EXCLUDED.two_pointers_attempted,
                two_point_percentage = EXCLUDED.two_point_percentage,
                three_pointers_made = EXCLUDED.three_pointers_made,
                three_pointers_attempted = EXCLUDED.three_pointers_attempted,
                three_point_percentage = EXCLUDED.three_point_percentage,
                field_goals_made = EXCLUDED.field_goals_made,
                field_goals_attempted = EXCLUDED.field_goals_attempted,
                field_goal_percentage = EXCLUDED.field_goal_percentage,
                offensive_rebounds = EXCLUDED.offensive_rebounds,
                defensive_rebounds = EXCLUDED.defensive_rebounds,
                total_rebounds = EXCLUDED.total_rebounds,
                steals = EXCLUDED.steals,
                turnovers = EXCLUDED.turnovers,
                assists = EXCLUDED.assists,
                blocks = EXCLUDED.blocks,
                blocks_received = EXCLUDED.blocks_received,
                fouls_committed = EXCLUDED.fouls_committed,
                fouls_drawn = EXCLUDED.fouls_drawn
            """,
            [
                {
                    "player_id": player.player_id,
                    "league_id": player.league_id,
                    "season": player.season,
                    **game.model_dump(by_alias=False),
                }
                for game in player.games
            ],
        )
