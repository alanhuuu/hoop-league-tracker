"""Fetch and parse league schedules and completed-game box scores from DScore."""

from ingestion.fetcher.exceptions import (
    EXPECTED_INGESTION_ERRORS,
    IngestionWorkflowError,
)
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.models import Game, GameBoxScore, GameStatus
from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.sources.dscore import DScoreClient


def fetch_schedule(*, league_id: int) -> ScheduleResult:
    """Return valid games and failures; unusable responses raise a workflow error."""
    client = DScoreClient()
    try:
        return parse_schedule(client.get_schedule(league_id))
    except EXPECTED_INGESTION_ERRORS as exc:
        raise IngestionWorkflowError(
            f"DScore schedule ingestion failed for league {league_id}: {exc}"
        ) from exc


def fetch_game_stats(*, games: list[Game]) -> IngestionResult[GameBoxScore]:
    """Fetch and parse completed games' box scores sequentially, in input order.

    Skip unplayed, postponed and unknown games without requesting statistics.
    Require final status F and a matching contest ID. Expected record failures
    are returned alongside successes; later games continue.
    The supplied schedule games are retained unchanged, including failed games.
    """
    client = DScoreClient()
    result = IngestionResult[GameBoxScore]()
    for game in games:
        if game.status != GameStatus.COMPLETED:
            continue
        try:
            record = parse_box_score(client.get_context_stats(game.id))
            if record.contest_id != game.id:
                raise ValueError("box-score contest ID does not match requested game")
            if record.status != "F":
                raise ValueError("box score is not final")
        except EXPECTED_INGESTION_ERRORS as exc:
            result.failures.append(RecordFailure(game.id, type(exc).__name__, str(exc)))
        else:
            result.records.append(record)
    return result
