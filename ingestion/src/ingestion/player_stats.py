"""Fetch player season statistics using KSS discovery and individual pages."""

from ingestion.models import PlayerSeasonStats
from ingestion.parsers.players_parser import parse_league_players, parse_player_stats
from ingestion.sources.kss_live import KSSClient


def fetch_player_season_stats(*, league_id: int, season: str) -> list[PlayerSeasonStats]:
    """Fetch one normalized snapshot per unique player, in leaderboard order.

    Fetch and parse pages sequentially. HTTP and validation errors propagate;
    an empty leaderboard returns an empty list.
    """
    client = KSSClient()
    players = parse_league_players(client.get_league_player_stats())
    return [
        parse_player_stats(
            client.get_player_stats(player_id),
            player_id,
            league_id=league_id,
            season=season,
        )
        for player_id in players
    ]
