"""Fetch and persist records with explicit, independent transaction boundaries."""

from contextlib import closing

import psycopg

from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule
from ingestion.logging import log_sync
from ingestion.models import Game, GameBoxScore, GameStatus, PlayerSeasonStats
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import (
    get_unsynced_game_ids,
    save_box_score,
    upsert_schedule,
)
from ingestion.persistence.player_game_persistence import upsert_player_game_stats
from ingestion.persistence.player_season_persistence import upsert_player_season_stats


def refresh_schedule(*, league_id: int, season: str) -> ScheduleResult:
    """Save valid schedule records in one transaction, preserving fetch failures.

    A persistence failure rolls back the entire batch and raises
    IngestionWorkflowError. No box scores are fetched or written.
    """
    outcome = IngestionResult[Game]() # Empty for now; Successes and failures are added as they occur

    with log_sync("schedule_refresh", outcome, id_name="contest_id", league_and_season=f"league_id={league_id} season={season}"):
        result = fetch_schedule(league_id=league_id)
        outcome.failures.extend(result.failures)
        if result.records:
            try:
                # Also close the connection if its context raises during commit.
                with closing(connect()) as conn, conn:
                    upsert_schedule(conn, result.records, league_id=result.league.id, season=season)
            except Exception as exc:
                outcome.failures.extend(
                    RecordFailure(game.id, type(exc).__name__, str(exc))
                    for game in result.records
                )
                if not isinstance(exc, (psycopg.Error, ValueError)):
                    raise
                raise IngestionWorkflowError(
                    f"Schedule persistence failed for league {league_id}: {exc}"
                ) from exc
            outcome.records.extend(result.records)
        return result


def refresh_game_stats(*, games: list[Game]) -> IngestionResult[GameBoxScore]:
    """Fetch unsynced completed games and commit each final box score separately.

    Schedule rows must already exist. Saved finals with both teams are skipped.
    Failed fetches or writes retain previous values and remain eligible for retry.
    Only committed records are returned as successes. The selection connection
    closes before fetching; write connections open after fetching finishes.
    """
    result = IngestionResult[GameBoxScore]()

    with log_sync("box_score_refresh", result, id_name="contest_id"):
        games = [game for game in games if game.status == GameStatus.COMPLETED]
        if not games:
            return result
        try:
            with closing(connect()) as conn, conn:
                unsynced_ids = get_unsynced_game_ids(conn, [game.id for game in games])
        except psycopg.Error as exc:
            raise IngestionWorkflowError(f"Box-score selection failed: {exc}") from exc
        games = [game for game in games if game.id in unsynced_ids]
        if not games:
            return result
        fetched = fetch_game_stats(games=games)
        result.failures.extend(fetched.failures)
        for box_score in fetched.records:
            try:
                with closing(connect()) as conn, conn:
                    save_box_score(conn, box_score)
            except Exception as exc:
                result.failures.append(
                    RecordFailure(box_score.contest_id, type(exc).__name__, str(exc))
                )
                if not isinstance(exc, (psycopg.Error, ValueError)):
                    raise
            else:
                result.records.append(box_score)
        return result


def refresh_player_season_stats(*, league_id: int, season: str, player_ids: list[int] | None = None,) -> IngestionResult[PlayerSeasonStats]:
    """Commit each player's season summary and game history in one transaction.

    Omit player_ids to discover players from the leaderboard, or supply IDs to
    refresh those players directly. An empty list makes no requests or writes.
    Schedule rows must already exist for all referenced KSS games. A failure
    rolls back both writes for that player; later players continue. Only committed
    snapshots are returned as successes. Fetching finishes before connections
    are opened. Missing records are not deleted.
    """
    result = IngestionResult[PlayerSeasonStats]()

    with log_sync(
        "player_season_stats_refresh", result, id_name="player_id",
        league_and_season=f"league_id={league_id} season={season}",
    ):
        fetched = fetch_player_season_stats(
            league_id=league_id, season=season, player_ids=player_ids,
        )
        result.failures.extend(fetched.failures)
        for player in fetched.records:
            try:
                with closing(connect()) as conn, conn:
                    upsert_player_season_stats(conn, player)
                    upsert_player_game_stats(conn, player)
            except Exception as exc:
                result.failures.append(
                    RecordFailure(player.player_id, type(exc).__name__, str(exc))
                )
                if not isinstance(exc, (psycopg.Error, ValueError)):
                    raise
            else:
                result.records.append(player)
        return result
