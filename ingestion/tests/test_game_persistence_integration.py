"""Game persistence checks against the migrated local PostgreSQL database."""

import os
from datetime import timedelta
from pathlib import Path

from psycopg import Connection, sql
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row
import pytest

from ingestion.persistence.database import connect
from ingestion.persistence.player_game_persistence import save_player_game_stats
from ingestion.models import Game, GameBoxScore
from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.persistence.game_persistence import (
    get_unsynced_game_ids,
    save_box_score,
    upsert_schedule,
)


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_DATABASE_TESTS") != "1",
    reason="Set RUN_DATABASE_TESTS=1 and DATABASE_URL to test PostgreSQL",
)

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def conn():
    with connect() as connection:
        # Match the migrated schema while keeping application records untouched.
        connection.execute("CREATE TEMP TABLE games (LIKE public.games INCLUDING ALL)")
        connection.execute("CREATE TEMP TABLE player_game_stats (LIKE public.player_game_stats INCLUDING ALL)")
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
def box_score():
    return parse_box_score((FIXTURES / "dscore_statistics_18328.json").read_bytes())


def read_game(conn: Connection, contest_id: int) -> dict:
    with conn.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(
            "SELECT * FROM games WHERE contest_id = %s", (contest_id,)
        ).fetchone()


def test_schedule_inserts_and_repeated_updates(conn, games):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    upsert_schedule(conn, games, league_id=290, season="2026-27")

    assert conn.execute("SELECT count(*) FROM games").fetchone() == (len(games),)
    for game in games:
        row = read_game(conn, game.id)
        assert row == {
            "contest_id": game.id,
            "league_id": 290,
            "season": "2026-27",
            "round": game.round,
            "time": game.time,
            "first_team_id": game.first_team_id,
            "second_team_id": game.second_team_id,
            "first_team_name": game.first_team.name,
            "second_team_name": game.second_team.name,
            "game_status": game.status.value,
            "score": game.score.model_dump(mode="json", by_alias=False)
            if game.score is not None else None,
            "winner_id": game.winner.id if game.winner is not None else None,
            "kss_live_id": game.kss_live_id,
            "genius_match_id": game.genius_match_id,
            "is_forfeit": game.is_forfeit,
            "message": None,
            "status": None,
            "first_referee": None,
            "second_referee": None,
            "third_referee": None,
            "delegate": None,
            "spectators": None,
            "first_team": None,
            "second_team": None,
        }

    # A reschedule updates every schedule field, including both team IDs.
    original = games[0]
    replacement = games[1].model_copy(update={
        "id": original.id,
        "round": original.round + 1,
        "time": original.time + timedelta(days=1),
        "kss_live_id": 999,
        "genius_match_id": 123,
        "is_forfeit": False,
    })
    upsert_schedule(conn, [replacement, replacement], league_id=291, season="2027-28")
    row = read_game(conn, original.id)
    assert (row["league_id"], row["season"]) == (291, "2027-28")
    assert row["round"] == replacement.round
    assert row["time"] == replacement.time
    assert row["first_team_id"] == replacement.first_team_id
    assert row["second_team_id"] == replacement.second_team_id
    assert row["first_team_name"] == replacement.first_team.name
    assert row["second_team_name"] == replacement.second_team.name
    assert row["score"] == replacement.score.model_dump(mode="json", by_alias=False)
    assert row["winner_id"] == replacement.winner.id
    assert (row["kss_live_id"], row["genius_match_id"], row["is_forfeit"]) == (999, 123, False)


def test_schedule_refresh_updates_names_without_changing_ids_or_box_score(conn, games, box_score):
    game = next(game for game in games if game.id == box_score.contest_id)
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    save_box_score(conn, box_score)
    before = read_game(conn, game.id)

    corrected = game.model_copy(update={
        "first_team": game.first_team.model_copy(update={"name": "Borac's novi sponzor"}),
        "second_team": game.second_team.model_copy(update={"name": "BKK Radnički — novo ime"}),
    })
    upsert_schedule(conn, [corrected, corrected], league_id=290, season="2026-27")
    assert read_game(conn, game.id) == {
        **before,
        "first_team_name": corrected.first_team.name,
        "second_team_name": corrected.second_team.name,
    }


@pytest.mark.parametrize("schedule_status", ["scheduled", "postponed"])
def test_box_score_updates_preserve_schedule_and_schedule_preserves_box_score(
    conn, games, box_score, schedule_status
):
    game = next(game for game in games if game.id == box_score.contest_id)
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    schedule_row = read_game(conn, game.id)
    save_box_score(conn, box_score)
    save_box_score(conn, box_score)
    row = read_game(conn, game.id)
    expected_box = box_score.model_dump(mode="json", by_alias=False, exclude={"first_team": {"players"}, "second_team": {"players"}})
    assert row == {**schedule_row, **expected_box}
    assert row["first_team_id"] != row["first_team"]["id"]
    assert row["second_team_id"] != row["second_team"]["id"]
    assert "players" not in row["first_team"]
    assert "players" not in row["second_team"]

    # A corrected snapshot replaces JSON, retaining strings as parameter values.
    payload = box_score.model_dump(mode="json", by_alias=False)
    payload["message"] = "Željko's correction; DROP TABLE games; --"
    payload["spectators"] += 1
    payload["first_team"]["name"] = "Corrected team name"
    payload["second_team"]["name"] = "Radnički's team"
    for side in ("first_team", "second_team"):
        payload[side]["totals"]["assists"] += 2
        payload[side]["totals"]["offensive_rebounds"] += 1
        payload[side]["totals"]["efficiency_index"] -= 3
    corrected = GameBoxScore.model_validate(payload)
    save_box_score(conn, corrected)
    save_box_score(conn, corrected)
    for side in ("first_team", "second_team"):
        payload[side].pop("players")
    assert read_game(conn, game.id) == {**schedule_row, **payload}

    # Unplayed/postponed schedule snapshots clear nullable schedule fields only.
    unplayed = game.model_dump()
    unplayed.update(status=schedule_status, time=game.time.replace(year=2100), score=None, winner=None, kss_live_id=None,
                    genius_match_id=None, is_forfeit=None)
    upsert_schedule(conn, [Game.model_validate(unplayed)], league_id=290, season="2026-27")
    upsert_schedule(conn, [Game.model_validate(unplayed)], league_id=290, season="2026-27")
    row = read_game(conn, game.id)
    assert row["game_status"] == ("postponed" if schedule_status == "postponed" else "unplayed")
    for column in ("score", "winner_id", "kss_live_id", "genius_match_id", "is_forfeit"):
        assert row[column] is None
    assert {column: row[column] for column in payload} == payload
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (1,)


def test_postponed_game_is_rescheduled_and_completed_using_the_same_row(conn, games):
    completed = next(game for game in games if game.status.value == "completed")
    payload = completed.model_dump(by_alias=True)
    payload.update(status="postponed", score=None, winner=None)
    postponed = Game.model_validate(payload)
    upsert_schedule(conn, [postponed, postponed], league_id=290, season="2026-27")
    assert read_game(conn, completed.id)["game_status"] == "postponed"

    payload.update(status="scheduled", time=completed.time.replace(year=2100))
    rescheduled = Game.model_validate(payload)
    upsert_schedule(conn, [rescheduled], league_id=290, season="2026-27")
    row = read_game(conn, completed.id)
    assert (row["game_status"], row["time"]) == ("unplayed", rescheduled.time)
    assert row["score"] is row["winner_id"] is None

    upsert_schedule(conn, [completed], league_id=290, season="2026-27")
    row = read_game(conn, completed.id)
    assert row["game_status"] == "completed"
    assert row["score"] == completed.score.model_dump()
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (1,)


def test_scheduled_game_becomes_completed_and_accepts_score_corrections(conn, games):
    completed = next(game for game in games if game.status.value == "completed")
    payload = completed.model_dump(by_alias=True)
    payload.update(time=completed.time.replace(year=2100), score=None, winner=None)
    unplayed = Game.model_validate(payload)
    upsert_schedule(conn, [unplayed], league_id=290, season="2026-27")
    row = read_game(conn, completed.id)
    assert (row["game_status"], row["score"], row["winner_id"]) == ("unplayed", None, None)

    # An incomplete result is retained as unknown, rather than marked completed.
    payload["score"] = completed.score.model_dump(by_alias=True)
    unknown = Game.model_validate(payload)
    upsert_schedule(conn, [unknown], league_id=290, season="2026-27")
    assert read_game(conn, completed.id)["game_status"] == "unknown"

    upsert_schedule(conn, [completed], league_id=290, season="2026-27")
    row = read_game(conn, completed.id)
    assert row["game_status"] == "completed"
    assert row["score"] == completed.score.model_dump()
    assert row["winner_id"] == completed.winner.id

    payload = completed.model_dump(by_alias=True)
    winning_quarter = "A1" if completed.winner.id == completed.first_team_id else "B1"
    payload["score"][winning_quarter] += 1
    corrected = Game.model_validate(payload)
    upsert_schedule(conn, [corrected, corrected], league_id=290, season="2026-27")
    row = read_game(conn, completed.id)
    assert row["game_status"] == "completed"
    assert row["score"] == corrected.score.model_dump()
    assert row["score"] != completed.score.model_dump()
    assert row["winner_id"] == corrected.winner.id
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (1,)


def test_caller_controls_commit_rollback_and_connection(conn, games, box_score):
    game = next(game for game in games if game.id == box_score.contest_id)
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    save_box_score(conn, box_score)
    assert not conn.closed
    assert conn.info.transaction_status == TransactionStatus.INTRANS
    conn.rollback()
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (0,)

    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    save_box_score(conn, box_score)
    conn.commit()
    saved = read_game(conn, game.id)
    upsert_schedule(conn, [game.model_copy(update={"round": game.round + 1})], league_id=290, season="2026-27")
    save_box_score(conn, box_score.model_copy(update={"message": "correction"}))
    conn.rollback()
    assert read_game(conn, game.id) == saved
    assert not conn.closed


def test_box_score_requires_existing_schedule(conn, box_score):
    with pytest.raises(ValueError, match=f"No schedule game found for contest {box_score.contest_id}"):
        save_box_score(conn, box_score)
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (0,)


def test_empty_schedule_is_noop(conn):
    upsert_schedule(conn, [], league_id=290, season="2026-27")
    assert conn.info.transaction_status == TransactionStatus.IDLE
    assert conn.execute("SELECT count(*) FROM games").fetchone() == (0,)


@pytest.mark.parametrize("game_status, box_status, missing_team, eligible", [
    ("completed", None, None, True),
    ("completed", "P", None, True),
    ("completed", "F", "first_team", True),
    ("completed", "F", "second_team", True),
    ("completed", "F", None, False),
    ("unplayed", None, None, False),
    ("unknown", None, None, False),
    ("postponed", None, None, False),
])
def test_select_unsynced_games(conn, games, box_score, game_status, box_status, missing_team, eligible):
    upsert_schedule(conn, games, league_id=290, season="2026-27")
    save_box_score(conn, box_score)
    save_player_game_stats(conn, box_score)
    conn.execute(
        "UPDATE games SET game_status = %s, status = %s WHERE contest_id = %s",
        (game_status, box_status, box_score.contest_id),
    )
    if missing_team:
        conn.execute(
            sql.SQL("UPDATE games SET {} = NULL WHERE contest_id = %s").format(
                sql.Identifier(missing_team),
            ),
            (box_score.contest_id,),
        )

    # Other eligible games and IDs without a schedule row must not leak in.
    ids = [box_score.contest_id, 999999]
    assert get_unsynced_game_ids(conn, ids) == ({box_score.contest_id} if eligible else set())
    assert get_unsynced_game_ids(conn, []) == set()
