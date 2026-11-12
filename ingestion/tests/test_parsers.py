"""Tests for source data parsers."""

from ingestion.parsers import games, players, teams


def test_parser_modules_are_available() -> None:
    assert [module.__name__ for module in (players, teams, games)] == [
        "ingestion.parsers.players",
        "ingestion.parsers.teams",
        "ingestion.parsers.games",
    ]
