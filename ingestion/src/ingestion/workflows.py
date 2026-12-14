"""Fetch and persist records with explicit, independent transaction boundaries."""

from contextlib import closing

import psycopg

from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule
from ingestion.models import Game, GameBoxScore, GameStatus, PlayerSeasonStats
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import (
    get_unsynced_game_ids,
    save_box_score,
    upsert_schedule,
)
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
    """Fetch unsynced completed games and commit each final box score separately.

    Schedule rows must already exist. Saved finals with both teams are skipped.
    Failed fetches or writes retain previous values and remain eligible for retry.
    Only committed records are returned as successes. The selection connection
    closes before fetching; write connections open after fetching finishes.
    """
    games = [game for game in games if game.status == GameStatus.COMPLETED]
    if not games:
        return IngestionResult()
    try:
        with closing(connect()) as conn, conn:
            unsynced_ids = get_unsynced_game_ids(conn, [game.id for game in games])
    except psycopg.Error as exc:
        raise IngestionWorkflowError(f"Box-score selection failed: {exc}") from exc
    games = [game for game in games if game.id in unsynced_ids]
    if not games:
        return IngestionResult()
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
    *, league_id: int, season: str, player_ids: list[int] | None = None,
) -> IngestionResult[PlayerSeasonStats]:
    """Commit each player's season summary and game history in one transaction.

    Omit player_ids to discover players from the leaderboard, or supply IDs to
    refresh those players directly. An empty list makes no requests or writes.
    Schedule rows must already exist for all referenced KSS games. A failure
    rolls back both writes for that player; later players continue. Only committed
    snapshots are returned as successes. Fetching finishes before connections
    are opened. Missing records are not deleted.
    """
    fetched = fetch_player_season_stats(
        league_id=league_id, season=season, player_ids=player_ids,
    )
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
