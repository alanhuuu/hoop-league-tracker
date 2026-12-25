"""Persist game schedules and box scores using a caller-owned transaction."""

from collections.abc import Iterable

from psycopg import Connection
from psycopg.types.json import Jsonb

from ingestion.models import Game, GameBoxScore


def get_unsynced_game_ids(conn: Connection, contest_ids: list[int]) -> set[int]:
    """Select completed games missing final team data or either player roster."""
    with conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT contest_id FROM games
            WHERE contest_id = ANY(%s)
              AND game_status = 'completed'
              AND (
                  status IS DISTINCT FROM 'F'
                  OR first_team IS NULL
                  OR second_team IS NULL
                  OR NOT EXISTS (
                      SELECT 1 FROM player_game_stats AS p
                      WHERE p.contest_id = games.contest_id
                        AND p.league_id = games.league_id AND p.season = games.season
                        AND p.team_id = games.first_team_id
                  )
                  OR NOT EXISTS (
                      SELECT 1 FROM player_game_stats AS p
                      WHERE p.contest_id = games.contest_id
                        AND p.league_id = games.league_id AND p.season = games.season
                        AND p.team_id = games.second_team_id
                  )
              )
            """,
            (contest_ids,),
        )
        return {row[0] for row in cursor.fetchall()}


def upsert_schedule(
    conn: Connection, games: Iterable[Game], *, league_id: int, season: str,
) -> None:
    """Insert or refresh schedule fields, preserving any stored box score.

    Pass parsed schedule records and their league/season context. This function
    does not commit, roll back, or close the connection; database errors propagate
    to the caller.
    """
    with conn.cursor() as cursor:
        for game in games:
            cursor.execute(
                """
                INSERT INTO games (
                    contest_id, league_id, season, round, time, first_team_id, second_team_id,
                    first_team_name, second_team_name, game_status, score, winner_id,
                    kss_live_id, genius_match_id, is_forfeit
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (contest_id) DO UPDATE SET
                    league_id = EXCLUDED.league_id,
                    season = EXCLUDED.season,
                    round = EXCLUDED.round,
                    time = EXCLUDED.time,
                    first_team_id = EXCLUDED.first_team_id,
                    second_team_id = EXCLUDED.second_team_id,
                    first_team_name = EXCLUDED.first_team_name,
                    second_team_name = EXCLUDED.second_team_name,
                    game_status = EXCLUDED.game_status,
                    score = EXCLUDED.score,
                    winner_id = EXCLUDED.winner_id,
                    kss_live_id = EXCLUDED.kss_live_id,
                    genius_match_id = EXCLUDED.genius_match_id,
                    is_forfeit = EXCLUDED.is_forfeit
                """,
                (
                    game.id,
                    league_id,
                    season,
                    game.round,
                    game.time,
                    game.first_team_id,
                    game.second_team_id,
                    game.first_team.name,
                    game.second_team.name,
                    game.status.value,
                    Jsonb(game.score.model_dump(mode="json", by_alias=False))
                    if game.score is not None else None,
                    game.winner.id if game.winner is not None else None,
                    game.kss_live_id,
                    game.genius_match_id,
                    game.is_forfeit,
                ),
            )


def save_box_score(conn: Connection, box_score: GameBoxScore) -> None:
    """Replace game details and both team box scores by contest ID.

    Persist the schedule first. Team JSON excludes players and includes identity, scores and totals,
    using English field names and preserving the separate box-score team IDs.
    Connection and transaction management belong to the caller.
    """
    with conn.cursor() as cursor:
        cursor.execute(
            """
            UPDATE games SET
                message = %s, status = %s, first_referee = %s,
                second_referee = %s, third_referee = %s, delegate = %s,
                spectators = %s, first_team = %s, second_team = %s
            WHERE contest_id = %s
            """,
            (
                box_score.message,
                box_score.status,
                box_score.first_referee,
                box_score.second_referee,
                box_score.third_referee,
                box_score.delegate,
                box_score.spectators,
                Jsonb(box_score.first_team.model_dump(mode="json", by_alias=False, exclude={"players"})),
                Jsonb(box_score.second_team.model_dump(mode="json", by_alias=False, exclude={"players"})),
                box_score.contest_id,
            ),
        )
        if cursor.rowcount == 0:
            raise ValueError(f"No schedule game found for contest {box_score.contest_id}")
