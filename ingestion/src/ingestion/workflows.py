"""Fetch and persist records with explicit, independent transaction boundaries."""

from contextlib import closing

import psycopg

from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule
from ingestion.models import Game, GameBoxScore, PlayerSeasonStats
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import save_box_score, upsert_schedule
from ingestion.persistence.player_game_persistence import upsert_player_game_stats
from ingestion.persistence.player_season_persistence import upsert_player_season_stats


def refresh_schedule(*, league_id: int) -> ScheduleResult:
    """Save valid schedule records in one transaction, preserving fetch failures.

    A persistence failure rolls back the entire batch and raises
    IngestionWorkflowError. No box scores are fetched or written.
    """
    result = fetch_schedule(league_id=league_id)
    if result.records:
        try:
            # Also close the connection if its context raises during commit.
            with closing(connect()) as conn, conn:
                upsert_schedule(conn, result.records)
        except (psycopg.Error, ValueError) as exc:
            raise IngestionWorkflowError(
                f"Schedule persistence failed for league {league_id}: {exc}"
            ) from exc
    return result


def refresh_game_stats(*, games: list[Game]) -> IngestionResult[GameBoxScore]:
    """Fetch completed games' box scores and commit each successful write separately.

    Schedule rows must already exist. Failed fetches or writes retain previous
    values and are reported without stopping later games. Only committed records
    are returned as successes. Fetching finishes before connections are opened.
    """
    fetched = fetch_game_stats(games=games)
    result = IngestionResult[GameBoxScore](failures=fetched.failures.copy())
    for box_score in fetched.records:
        try:
            with closing(connect()) as conn, conn:
                save_box_score(conn, box_score)
        except (psycopg.Error, ValueError) as exc:
            result.failures.append(
                RecordFailure(box_score.contest_id, type(exc).__name__, str(exc))
            )
        else:
            result.records.append(box_score)
    return result


def refresh_player_season_stats(
    *, league_id: int, season: str,
) -> IngestionResult[PlayerSeasonStats]:
    """Commit each player's season summary and game history in one transaction.

    Schedule rows must already exist for all referenced KSS games. A failure
    rolls back both writes for that player; later players continue. Only committed
    snapshots are returned as successes. Fetching finishes before connections
    are opened. Missing records are not deleted.
    """
    fetched = fetch_player_season_stats(league_id=league_id, season=season)
    result = IngestionResult[PlayerSeasonStats](failures=fetched.failures.copy())
    for player in fetched.records:
        try:
            with closing(connect()) as conn, conn:
                upsert_player_season_stats(conn, player)
                upsert_player_game_stats(conn, player)
        except (psycopg.Error, ValueError) as exc:
            result.failures.append(
                RecordFailure(player.player_id, type(exc).__name__, str(exc))
            )
        else:
            result.records.append(player)
    return result
