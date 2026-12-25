"""DScore performance snapshots against the fresh PostgreSQL schema."""

import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
import pytest

from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import upsert_schedule, save_box_score, get_unsynced_game_ids
from ingestion.persistence.player_game_persistence import save_player_game_stats

pytestmark = pytest.mark.skipif(os.environ.get("RUN_DATABASE_TESTS") != "1", reason="PostgreSQL tests are opt-in")
FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def conn():
    with connect() as conn:
        for table in ("games", "player_game_stats"):
            conn.execute(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)")
        conn.commit()
        yield conn
        conn.rollback()


@pytest.fixture
def box():
    return parse_box_score((FIXTURES / "dscore_statistics_18328.json").read_bytes())


@pytest.fixture
def game(box):
    return next(g for g in parse_schedule((FIXTURES / "dscore_schedule.json").read_bytes()).records if g.id == box.contest_id)


def rows(conn):
    return conn.cursor(row_factory=dict_row).execute("SELECT * FROM player_game_stats ORDER BY player_id").fetchall()


def save(conn, box):
    save_box_score(conn, box)
    save_player_game_stats(conn, box)


def test_complete_snapshot_repeats_without_duplicates_and_preserves_all_stats(conn, box, game):
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    save(conn, box)
    before = rows(conn)
    save(conn, box)
    assert rows(conn) == before
    assert len(before) == 24
    for side, team in (("first", box.first_team), ("second", box.second_team)):
        for player in team.players:
            row = next(r for r in before if r["player_id"] == player.player_id)
            assert row == {**player.model_dump(), "contest_id": game.id, "league_id": 290, "season": "2026-27",
                "team_id": getattr(game, f"{side}_team_id"), "team_name": getattr(game, f"{side}_team").name,
                "matchup": f"{game.first_team.name} – {game.second_team.name}"}
    assert get_unsynced_game_ids(conn, [game.id]) == set()
    # Player lists live only in the performance table, not duplicated in team JSON.
    assert "players" not in conn.execute("SELECT first_team FROM games").fetchone()[0]


def test_missing_players_on_either_side_trigger_retry(conn, box, game):
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    save_box_score(conn, box)
    assert get_unsynced_game_ids(conn, [game.id]) == {game.id}
    for team_id in (game.first_team_id, game.second_team_id):
        save_player_game_stats(conn, box)
        conn.execute("DELETE FROM player_game_stats WHERE team_id = %s", (team_id,))
        assert get_unsynced_game_ids(conn, [game.id]) == {game.id}
    save_player_game_stats(conn, box)
    assert get_unsynced_game_ids(conn, [game.id]) == set()


def test_corrections_replace_removed_players_and_keep_other_games(conn, box, game):
    other = game.model_copy(update={"id": 99999})
    upsert_schedule(conn, [game, other], league_id=290, season="2026-27")
    save(conn, box)
    save(conn, box.model_copy(update={"contest_id": other.id}))
    changed = box.model_copy(deep=True)
    removed = changed.first_team.players.pop()
    changed.first_team.players[0].player_name = "Željko's player; DROP TABLE games; --"
    changed.first_team.players[0].assists += 1
    save(conn, changed)
    all_rows = rows(conn)
    assert len(all_rows) == 47
    assert not any(r["player_id"] == removed.player_id and r["contest_id"] == game.id for r in all_rows)
    assert len([r for r in all_rows if r["contest_id"] == other.id]) == 24
    assert next(r for r in all_rows if r["contest_id"] == game.id and r["player_id"] == changed.first_team.players[0].player_id)["player_name"] == changed.first_team.players[0].player_name


def test_zero_minutes_signed_efficiency_and_game_membership_are_preserved(conn, box, game):
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    zero = box.first_team.players[0].model_copy(update={key: 0 for key in box.first_team.players[0].__class__.model_fields if key not in ("player_id", "player_name")})
    zero.efficiency_index = -2
    changed = box.model_copy(deep=True)
    changed.first_team.players[0] = zero
    save(conn, changed)
    row = next(r for r in rows(conn) if r["player_id"] == zero.player_id)
    assert (row["minutes"], row["points"], row["total_rebounds"], row["efficiency_index"]) == (0, 0, 0, -2)
    assert row["team_id"] == game.first_team_id
    assert row["team_id"] != box.first_team.id


def test_contest_identity_is_independent_of_kss_reference(conn, box, game):
    game = game.model_copy(update={"kss_live_id": None})
    decoy = game.model_copy(update={"id": 5, "kss_live_id": game.id})
    upsert_schedule(conn, [game, decoy], league_id=290, season="2026-27")
    save(conn, box)
    assert {r["contest_id"] for r in rows(conn)} == {18328}
    assert get_unsynced_game_ids(conn, [5, game.id]) == {5}


def test_missing_schedule_and_nonfinal_box_scores_are_rejected(conn, box):
    with pytest.raises(ValueError, match="No schedule game"):
        save_player_game_stats(conn, box)
    with pytest.raises(ValueError, match="not final"):
        save_player_game_stats(conn, box.model_copy(update={"status": "P"}))
    assert rows(conn) == []


def test_game_and_players_roll_back_together_after_late_player_failure(conn, box, game):
    upsert_schedule(conn, [game], league_id=290, season="2026-27")
    conn.commit()
    save(conn, box)
    conn.commit()
    before = rows(conn)
    old_team = conn.execute("SELECT first_team FROM games").fetchone()[0]
    conn.execute("ALTER TABLE player_game_stats ADD CHECK (assists < 90)")
    conn.commit()
    bad = box.model_copy(deep=True)
    bad.first_team.totals.assists = 99
    bad.second_team.players[-1].assists = 99
    with pytest.raises(psycopg.errors.CheckViolation):
        save(conn, bad)
    conn.rollback()
    assert rows(conn) == before
    assert conn.execute("SELECT first_team FROM games").fetchone()[0] == old_team
    assert not conn.closed
