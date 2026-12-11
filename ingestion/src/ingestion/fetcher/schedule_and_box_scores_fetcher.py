"""Fetch and parse league schedules and completed-game box scores from DScore."""

from ingestion.models import Game, GameBoxScore, GameStatus, LeagueSchedule
from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.sources.dscore import DScoreClient


def fetch_schedule(*, league_id: int) -> LeagueSchedule:
    """Fetch and parse a league's full schedule."""
    client = DScoreClient()
    return parse_schedule(client.get_schedule(league_id))


def fetch_game_stats(*, games: list[Game]) -> list[GameBoxScore]:
    """Fetch and parse completed games' box scores sequentially, in input order.

    Skip unplayed and unknown games without requesting statistics. HTTP and
    parsing errors propagate without returning partial results.
    """
    client = DScoreClient()
    return [
        parse_box_score(client.get_context_stats(game.id))
        for game in games
        if game.status == GameStatus.COMPLETED
    ]
