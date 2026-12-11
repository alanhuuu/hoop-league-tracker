"""Discover players and fetch their normalized season statistics from KSS."""

from ingestion.fetcher.exceptions import (
    EXPECTED_INGESTION_ERRORS,
    IngestionWorkflowError,
)
from ingestion.fetcher.results import IngestionResult, RecordFailure
from ingestion.models import PlayerSeasonStats
from ingestion.parsers.players_parser import parse_league_players, parse_player_stats
from ingestion.sources.kss_live import KSSClient


def fetch_player_season_stats(*, league_id: int, season: str) -> IngestionResult[PlayerSeasonStats]:
    """Fetch one normalized snapshot per unique player, in leaderboard order.

    Unusable leaderboard responses raise IngestionWorkflowError. Malformed rows
    and expected individual-page failures are reported; later players continue.
    """
    client = KSSClient()
    try:
        discovery = parse_league_players(client.get_league_player_stats())
    except EXPECTED_INGESTION_ERRORS as exc:
        raise IngestionWorkflowError(
            f"KSS player discovery failed for league {league_id}: {exc}"
        ) from exc

    result = IngestionResult[PlayerSeasonStats](failures=discovery.failures.copy())
    for player_id, _ in discovery.records:
        try:
            record = parse_player_stats(
                client.get_player_stats(player_id),
                player_id,
                league_id=league_id,
                season=season,
            )
        except EXPECTED_INGESTION_ERRORS as exc:
            result.failures.append(RecordFailure(player_id, type(exc).__name__, str(exc)))
        else:
            result.records.append(record)
    return result
