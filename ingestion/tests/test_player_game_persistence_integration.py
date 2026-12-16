"""KSS player game persistence against the migrated PostgreSQL schema."""

import os
from pathlib import Path

import psycopg
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row
import pytest

from ingestion.models import PlayerGameStats, PlayerSeasonStats
from ingestion.parsers.games_parser import parse_schedule
from ingestion.parsers.players_parser import parse_player_stats
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import upsert_schedule
from ingestion.persistence.player_game_persistence import upsert_player_game_stats


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_DATABASE_TESTS") != "1",
    reason="Set RUN_DATABASE_TESTS=1 and DATABASE_URL to test PostgreSQL",
)

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def conn():
    with connect() as connection:
        # Temporary copies exercise the real schema without changing app records.
        connection.execute("CREATE TEMP TABLE games (LIKE public.games INCLUDING ALL)")
        connection.execute(
            "CREATE TEMP TABLE player_game_stats (LIKE public.player_game_stats INCLUDING ALL)"
        )
        connection.commit()
        try:
            yield connection
        finally:
            connection.rollback()


@pytest.fixture
def games():
    result = parse_schedule((FIXTURES / "dscore_schedule.json").read_bytes())
    assert result.status == "success"
    return result.records


@pytest.fixture
def player():
    return parse_player_stats(
        (FIXTURES / "kss_player_15.html").read_text(encoding="utf-8"),
        15, league_id=290, season="2026-27",
    )


def read_rows(conn):
    with conn.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(
            "SELECT * FROM player_game_stats ORDER BY player_id, league_id, season, kss_live_id"
        ).fetchall()


def expected_rows(player):
    return [
        {
            "player_id": player.player_id,
            "league_id": player.league_id,
            "season": player.season,
            **game.model_dump(by_alias=False),
        }
        for game in sorted(player.games, key=lambda game: game.kss_live_id)
    ]


def test_insert_and_repeated_ingestion(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)
    upsert_player_game_stats(conn, player)

    assert len(player.games) == 6
    assert read_rows(conn) == expected_rows(player)


def test_statistical_corrections_replace_existing_values(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)
    payload = player.model_dump()
    game = payload["games"][0]
    game["matchup"] = "Željko's team; DROP TABLE player_game_stats; --"
    game["assists"] += 1
    game["free_throw_percentage"] = 66.7
    game["efficiency_index"] = -3
    corrected = PlayerSeasonStats.model_validate(payload)

    upsert_player_game_stats(conn, corrected)
    upsert_player_game_stats(conn, corrected)
    assert read_rows(conn) == expected_rows(corrected)


@pytest.mark.parametrize("efficiency", [0, -2])
def test_zero_minute_and_zero_stat_rows_are_preserved(conn, games, player, efficiency):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player.model_copy(update={"games": [player.games[0]]}))
    zero = player.games[0].model_dump()
    zero.update({field: 0 for field in zero if field not in ("kss_live_id", "matchup")})
    zero["efficiency_index"] = efficiency
    snapshot = player.model_copy(update={"games": [PlayerGameStats.model_validate(zero)]})

    upsert_player_game_stats(conn, snapshot)
    assert read_rows(conn) == expected_rows(snapshot)


def test_zero_performance_is_distinct_from_missing_history(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    zero = player.games[0].model_dump()
    zero.update({field: 0 for field in zero if field not in ("kss_live_id", "matchup")})
    snapshot = player.model_copy(update={"games": [PlayerGameStats.model_validate(zero)]})
    upsert_player_game_stats(conn, snapshot)

    with conn.cursor(row_factory=dict_row) as cursor:
        rows = cursor.execute(
            """
            SELECT g.kss_live_id, p.player_id, p.minutes, p.points
            FROM games AS g
            LEFT JOIN player_game_stats AS p
                ON p.kss_live_id = g.kss_live_id
                AND p.player_id = %s AND p.league_id = %s AND p.season = %s
            WHERE g.kss_live_id = ANY(%s)
            """,
            (player.player_id, player.league_id, player.season,
             [player.games[0].kss_live_id, player.games[1].kss_live_id]),
        ).fetchall()
    by_id = {row["kss_live_id"]: row for row in rows}
    assert by_id == {
        player.games[0].kss_live_id: {
            "kss_live_id": player.games[0].kss_live_id,
            "player_id": player.player_id, "minutes": 0, "points": 0,
        },
        player.games[1].kss_live_id: {
            "kss_live_id": player.games[1].kss_live_id,
            "player_id": None, "minutes": None, "points": None,
        },
    }
    assert len(rows) == 2
    assert read_rows(conn) == expected_rows(snapshot)


def test_game_history_joins_to_correct_dscore_contests(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    # A DScore contest ID equal to a KSS ID must not be used as the match.
    decoy = games[0].model_copy(update={"id": player.games[0].kss_live_id, "kss_live_id": 999999})
    upsert_schedule(conn, [decoy], league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)

    expected_contests = {game.kss_live_id: game.id for game in games}
    rows = conn.execute(
        """
        SELECT p.kss_live_id, g.contest_id, p.matchup, p.points
        FROM player_game_stats AS p
        JOIN games AS g ON g.kss_live_id = p.kss_live_id
        WHERE p.player_id = %s AND p.league_id = %s AND p.season = %s
        ORDER BY p.kss_live_id
        """,
        (player.player_id, player.league_id, player.season),
    ).fetchall()
    assert rows == [
        (game.kss_live_id, expected_contests[game.kss_live_id], game.matchup, game.points)
        for game in sorted(player.games, key=lambda game: game.kss_live_id)
    ]
    assert len(rows) == len(player.games)
    assert all(contest_id != decoy.id for _, contest_id, _, _ in rows)


@pytest.mark.parametrize("context", [
    {"player_id": 16}, {"league_id": 291}, {"season": "2027-28"},
])
def test_composite_key_keeps_player_and_competition_rows_separate(conn, games, player, context):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    other = player.model_copy(update=context)
    upsert_player_game_stats(conn, player)
    upsert_player_game_stats(conn, other)
    upsert_player_game_stats(conn, player)

    assert read_rows(conn) == expected_rows(player) + expected_rows(other)


@pytest.mark.parametrize("schedule_state", ["missing", "wrong_namespace"])
def test_missing_game_prevents_the_entire_player_batch(conn, games, player, schedule_state):
    missing_id = player.games[-1].kss_live_id
    existing = [game for game in games if game.kss_live_id != missing_id]
    if schedule_state == "wrong_namespace":
        # Matching a DScore contest ID must not satisfy the KSS game ID check.
        existing.append(games[0].model_copy(update={"id": missing_id, "kss_live_id": None}))
    upsert_schedule(conn, existing, league_id=290, season="2026-27")

    with pytest.raises(ValueError, match=f"No schedule games found for KSS IDs: \\[{missing_id}\\]"):
        upsert_player_game_stats(conn, player)
    assert read_rows(conn) == []


def test_empty_history_is_noop_and_does_not_delete_previous_rows(conn, games, player):
    empty = player.model_copy(update={"games": []})
    upsert_player_game_stats(conn, empty)
    assert conn.info.transaction_status == TransactionStatus.IDLE

    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)
    upsert_player_game_stats(conn, empty)
    assert read_rows(conn) == expected_rows(player)


def test_caller_controls_commit_rollback_and_connection(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)
    assert conn.info.transaction_status == TransactionStatus.INTRANS
    assert not conn.closed
    conn.rollback()
    assert read_rows(conn) == []
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (0,)

    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_player_game_stats(conn, player)
    conn.commit()
    saved = read_rows(conn)
    correction = player.games[0].model_copy(update={"assists": 99})
    upsert_player_game_stats(conn, player.model_copy(update={"games": [correction]}))
    conn.rollback()
    assert read_rows(conn) == saved
    assert not conn.closed


def test_database_errors_propagate_and_caller_can_roll_back(conn, games, player):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    conn.commit()
    conn.execute("ALTER TABLE player_game_stats ADD CHECK (assists < 90)")
    conn.commit()
    bad_game = player.games[-1].model_copy(update={"assists": 99})
    invalid_batch = player.model_copy(update={"games": [*player.games[:-1], bad_game]})

    with pytest.raises(psycopg.errors.CheckViolation):
        upsert_player_game_stats(conn, invalid_batch)
    assert conn.info.transaction_status == TransactionStatus.INERROR
    assert not conn.closed
    conn.rollback()
    assert read_rows(conn) == []
