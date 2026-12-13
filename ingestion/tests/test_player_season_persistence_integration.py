"""KSS season summary persistence against the migrated PostgreSQL schema."""

import os
from pathlib import Path

import psycopg
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row
import pytest

from ingestion.models import PlayerSeasonStats
from ingestion.parsers.players_parser import parse_player_stats
from ingestion.persistence.database import connect
from ingestion.persistence.player_season_persistence import upsert_player_season_stats


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_DATABASE_TESTS") != "1",
    reason="Set RUN_DATABASE_TESTS=1 and DATABASE_URL to test PostgreSQL",
)

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def conn():
    with connect() as connection:
        # Exercise the migrated schema without changing application records.
        connection.execute(
            "CREATE TEMP TABLE player_season_stats (LIKE public.player_season_stats INCLUDING ALL)"
        )
        connection.execute(
            "CREATE TEMP TABLE player_game_stats (LIKE public.player_game_stats INCLUDING ALL)"
        )
        connection.commit()
        try:
            yield connection
        finally:
            connection.rollback()


@pytest.fixture
def player():
    return parse_player_stats(
        (FIXTURES / "kss_player_15.html").read_text(encoding="utf-8"),
        15, league_id=290, season="2026-27",
    )


def read_rows(conn):
    with conn.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(
            "SELECT * FROM player_season_stats ORDER BY player_id, league_id, season"
        ).fetchall()


def expected_row(player):
    return player.model_dump(mode="json", by_alias=False, exclude={"games"})


def test_insert_and_repeated_ingestion_preserve_published_summary(conn, player):
    upsert_player_season_stats(conn, player)
    assert read_rows(conn) == [expected_row(player)]

    upsert_player_season_stats(conn, player)
    assert read_rows(conn) == [expected_row(player)]
    assert conn.execute("SELECT count(*) FROM player_game_stats").fetchone() == (0,)


def test_corrections_replace_all_non_key_fields(conn, player):
    upsert_player_season_stats(conn, player)
    payload = player.model_dump()
    payload.update(
        player_name="Željko's name; DROP TABLE player_season_stats; --",
        team_name="New team's name",
        games_played=7,
    )
    payload["totals"].update(assists=25, free_throw_percentage=62.07, efficiency_index=-3)
    payload["averages"].update(assists=3.57, free_throw_percentage=62.07, efficiency_index=-0.43)
    corrected = PlayerSeasonStats.model_validate(payload)

    upsert_player_season_stats(conn, corrected)
    upsert_player_season_stats(conn, corrected)
    assert read_rows(conn) == [expected_row(corrected)]


@pytest.mark.parametrize("efficiency", [0, -2])
def test_zero_values_replace_existing_statistics(conn, player, efficiency):
    upsert_player_season_stats(conn, player)
    payload = player.model_dump()
    payload.update(games_played=0, games=[])
    for section in ("totals", "averages"):
        payload[section] = {field: 0 for field in payload[section]}
        payload[section]["efficiency_index"] = efficiency
    zero = PlayerSeasonStats.model_validate(payload)

    upsert_player_season_stats(conn, zero)
    assert read_rows(conn) == [expected_row(zero)]


@pytest.mark.parametrize("context", [
    {"player_id": 16}, {"league_id": 291}, {"season": "2027-28"},
])
def test_composite_key_keeps_player_and_competition_rows_separate(conn, player, context):
    other = player.model_copy(update={
        **context,
        "team_name": "Other season or competition team",
        "totals": player.totals.model_copy(update={"assists": 99}),
        "averages": player.averages.model_copy(update={"assists": 16.5}),
    })
    upsert_player_season_stats(conn, player)
    upsert_player_season_stats(conn, other)
    upsert_player_season_stats(conn, player)

    assert read_rows(conn) == [expected_row(player), expected_row(other)]


def test_game_history_does_not_affect_published_summary(conn, player):
    upsert_player_season_stats(conn, player)
    upsert_player_season_stats(conn, player.model_copy(update={"games": []}))

    assert read_rows(conn) == [expected_row(player)]
    assert conn.execute("SELECT count(*) FROM player_game_stats").fetchone() == (0,)


def test_caller_controls_commit_rollback_and_connection(conn, player):
    upsert_player_season_stats(conn, player)
    assert conn.info.transaction_status == TransactionStatus.INTRANS
    assert not conn.closed
    conn.rollback()
    assert read_rows(conn) == []

    upsert_player_season_stats(conn, player)
    conn.commit()
    upsert_player_season_stats(conn, player.model_copy(update={"team_name": "Correction"}))
    conn.rollback()
    assert read_rows(conn) == [expected_row(player)]
    assert not conn.closed


def test_database_errors_propagate_and_caller_can_roll_back(conn, player):
    upsert_player_season_stats(conn, player)
    conn.execute("ALTER TABLE player_season_stats ADD CHECK (games_played < 90)")
    conn.commit()

    with pytest.raises(psycopg.errors.CheckViolation):
        upsert_player_season_stats(conn, player.model_copy(update={"games_played": 99}))
    assert conn.info.transaction_status == TransactionStatus.INERROR
    assert not conn.closed
    conn.rollback()
    assert read_rows(conn) == [expected_row(player)]
