"""Persist published KSS season summaries using a caller-owned transaction."""

from psycopg import Connection
from psycopg.types.json import Jsonb

from ingestion.models import PlayerSeasonStats


def upsert_player_season_stats(conn: Connection, player: PlayerSeasonStats) -> None:
    """Insert or replace a season summary by player, league and season.

    Store the published totals and averages, including shooting percentages,
    using English field names. Game histories are ignored. This function does
    not commit, roll back, or close the connection; database errors propagate
    to the caller.
    """
    with conn.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO player_season_stats (
                player_id, player_name, league_id, season, team_name,
                games_played, totals, averages
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (player_id, league_id, season) DO UPDATE SET
                player_name = EXCLUDED.player_name,
                team_name = EXCLUDED.team_name,
                games_played = EXCLUDED.games_played,
                totals = EXCLUDED.totals,
                averages = EXCLUDED.averages
            """,
            (
                player.player_id,
                player.player_name,
                player.league_id,
                player.season,
                player.team_name,
                player.games_played,
                Jsonb(player.totals.model_dump(mode="json", by_alias=False)),
                Jsonb(player.averages.model_dump(mode="json", by_alias=False)),
            ),
        )
