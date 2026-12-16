"""Verify workflow commits and rollback boundaries using real PostgreSQL."""

import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import httpx
import psycopg
from bs4 import BeautifulSoup
from psycopg import sql
from psycopg.rows import dict_row
import pytest

from ingestion import workflows
from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.results import IngestionResult, RecordFailure
from ingestion.models import Game, GameStatus
from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.parsers.players_parser import parse_player_stats
from ingestion.persistence.database import connect
from ingestion.persistence.game_persistence import save_box_score
from ingestion.sources.dscore import DScoreClient
from ingestion.sources.kss_live import KSSClient


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_DATABASE_TESTS") != "1",
    reason="Set RUN_DATABASE_TESTS=1 and DATABASE_URL to test PostgreSQL",
)

FIXTURES = Path(__file__).parent / "fixtures"
TABLES = ("games", "player_season_stats", "player_game_stats")


def test_scheduler_orders_real_writes_and_reuses_saved_finals(
    database, fetched, schedule, box_score, player, monkeypatch,
):
    from ingestion import scheduler

    now = [datetime(2026, 12, 8, tzinfo=timezone.utc)]
    monkeypatch.setattr(scheduler, "utc_now", lambda: now[0])
    runner = scheduler.Scheduler()
    runner.tick()
    saved_games = read_rows(database, "games")
    assert len(saved_games) == len(schedule.records)
    assert next(row for row in saved_games if row["contest_id"] == box_score.contest_id)["status"] == "F"
    assert len(read_rows(database, "player_game_stats")) == len(player.games)
    assert len(read_rows(database, "player_season_stats")) == 1

    # A second automatic run skips the saved final and upserts player history.
    # If the workflow fetches that final again, this changed payload would show up.
    fetched[0].records = [box_score.model_copy(update={"spectators": 12345})]
    now[0] += timedelta(days=1)
    runner.tick()
    assert read_rows(database, "games") == saved_games
    assert len(read_rows(database, "player_game_stats")) == len(player.games)


def test_scheduler_logs_workflow_exception_once_and_recovers(
    database, fetched, schedule, monkeypatch, caplog,
):
    from unittest.mock import Mock

    from ingestion import scheduler

    fetch = Mock(side_effect=[IngestionWorkflowError("Schedule unavailable"), schedule])
    monkeypatch.setattr(workflows, "fetch_schedule", fetch)
    runner = scheduler.Scheduler()
    caplog.set_level(logging.INFO, logger="ingestion")
    runner.tick()
    assert read_rows(database, "games") == []
    assert sum(bool(record.exc_info) for record in caplog.records) == 1
    assert "aborted=true" in caplog.text
    assert "retrying on the next tick" in caplog.text
    assert "Synchronization completed" not in caplog.text

    caplog.clear()
    runner.tick()
    assert len(read_rows(database, "games")) == len(schedule.records)
    assert "status=success" in caplog.text
    assert not any(record.exc_info for record in caplog.records)


@pytest.fixture
def database(monkeypatch):
    # Independent connections must see committed writes, without touching app data.
    schema = f"workflow_test_{uuid4().hex}"
    with connect() as conn:
        conn.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        for table in TABLES:
            conn.execute(
                sql.SQL("CREATE TABLE {}.{} (LIKE public.{} INCLUDING ALL)").format(
                    sql.Identifier(schema), sql.Identifier(table), sql.Identifier(table),
                )
            )

    connections = []

    def connect_db():
        connection = psycopg.connect(
            os.environ["DATABASE_URL"], options=f"-csearch_path={schema},public",
        )
        connections.append(connection)
        return connection

    monkeypatch.setattr(workflows, "connect", connect_db)
    try:
        yield connect_db
    finally:
        try:
            assert all(connection.closed for connection in connections)
        finally:
            for connection in connections:
                connection.close()
            with connect() as conn:
                conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


@pytest.fixture
def schedule():
    return parse_schedule((FIXTURES / "dscore_schedule.json").read_bytes())


@pytest.fixture
def box_score():
    return parse_box_score((FIXTURES / "dscore_statistics_18328.json").read_bytes())


@pytest.fixture
def player():
    return parse_player_stats(
        (FIXTURES / "kss_player_15.html").read_text(encoding="utf-8"),
        15, league_id=290, season="2026-27",
    )


@pytest.fixture
def fetched(monkeypatch, schedule, box_score, player):
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    boxes = IngestionResult(records=[box_score])
    players = IngestionResult(records=[player])

    def fetch_boxes(*, games):
        ids = {game.id for game in games}
        return IngestionResult(
            records=[box for box in boxes.records if box.contest_id in ids],
            failures=boxes.failures.copy(),
        )

    monkeypatch.setattr(workflows, "fetch_game_stats", fetch_boxes)
    monkeypatch.setattr(workflows, "fetch_player_season_stats", lambda **kwargs: players)
    return boxes, players


def read_rows(database, table):
    with database() as conn:
        with conn.cursor(row_factory=dict_row) as cursor:
            return cursor.execute(
                sql.SQL("SELECT * FROM {} AS t ORDER BY to_jsonb(t)::text").format(
                    sql.Identifier(table),
                )
            ).fetchall()


@pytest.mark.parametrize("league_id, season", [(290, "2026-27"), (291, "2027-28")])
def test_schedule_persists_competition_context(database, fetched, schedule, league_id, season):
    schedule.league = schedule.league.model_copy(update={"id": league_id})
    workflows.refresh_schedule(league_id=league_id, season=season)
    rows = read_rows(database, "games")
    assert len(rows) == len(schedule.records)
    assert {(row["league_id"], row["season"]) for row in rows} == {(league_id, season)}


def test_repeated_refreshes_and_corrections(database, fetched, schedule, box_score, player):
    for run in range(2):
        assert workflows.refresh_schedule(league_id=290, season="2026-27").status == "success"
        assert workflows.refresh_game_stats(games=schedule.records).records == (
            [box_score] if run == 0 else []
        )
        assert workflows.refresh_player_season_stats(
            league_id=290, season="2026-27",
        ).records == [player]
    assert len(read_rows(database, "games")) == len(schedule.records)
    assert read_rows(database, "player_season_stats") == [
        player.model_dump(mode="json", exclude={"games"}),
    ]
    assert len(read_rows(database, "player_game_stats")) == len(player.games)

    _, players = fetched
    corrected_box = box_score.model_copy(update={"spectators": 12345})
    corrected_player = player.model_copy(update={
        "team_name": "Corrected team",
        "totals": player.totals.model_copy(update={"assists": 99}),
        "games": [player.games[0].model_copy(update={"assists": 99}), *player.games[1:]],
    })
    players.records = [corrected_player]
    # The sync workflow skips saved finals; explicit corrections use the writer.
    with database() as conn:
        save_box_score(conn, corrected_box)
    workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert next(row for row in read_rows(database, "games")
                if row["contest_id"] == box_score.contest_id)["spectators"] == 12345
    assert read_rows(database, "player_season_stats") == [
        corrected_player.model_dump(mode="json", exclude={"games"}),
    ]
    assert next(row for row in read_rows(database, "player_game_stats")
                if row["kss_live_id"] == player.games[0].kss_live_id)["assists"] == 99


def test_schedule_batch_rolls_back_on_later_error(database, fetched, schedule, caplog):
    workflows.refresh_schedule(league_id=290, season="2026-27")
    saved = read_rows(database, "games")
    schedule.records = [
        schedule.records[0].model_copy(update={"round": 88}),
        schedule.records[1].model_copy(update={"round": 99}),
    ]
    with database() as conn:
        conn.execute("ALTER TABLE games ADD CHECK (round < 90)")

    caplog.clear()
    caplog.set_level(logging.INFO, logger="ingestion.logging")
    with pytest.raises(IngestionWorkflowError) as error:
        workflows.refresh_schedule(league_id=290, season="2026-27")
    assert isinstance(error.value.__cause__, psycopg.errors.CheckViolation)
    assert read_rows(database, "games") == saved
    assert "status=failed saved=0 failed=2" in caplog.text
    assert "aborted=true" in caplog.text
    assert sum(bool(record.exc_info) for record in caplog.records) == 1


def test_conflicting_postponement_preserves_stored_game_and_updates_valid_records(database, monkeypatch):
    payload = json.loads((FIXTURES / "dscore_schedule.json").read_text())
    monkeypatch.setattr(DScoreClient, "get_schedule", lambda self, league_id: payload)
    assert workflows.refresh_schedule(league_id=290, season="2026-27").status == "success"
    before = {row["contest_id"]: row for row in read_rows(database, "games")}

    conflicting, valid = payload["contests"][:2]
    conflicting["status"] = "postponed"  # Still carries its completed score/winner.
    valid.update(status="postponed", score=None, winner=None)
    result = workflows.refresh_schedule(league_id=290, season="2026-27")

    assert result.status == "partial"
    assert [failure.record_id for failure in result.failures] == [conflicting["id"]]
    after = {row["contest_id"]: row for row in read_rows(database, "games")}
    assert after[conflicting["id"]] == before[conflicting["id"]]
    assert after[valid["id"]]["game_status"] == "postponed"
    assert after[valid["id"]]["score"] is after[valid["id"]]["winner_id"] is None


def test_box_score_failure_preserves_schedule_and_other_commits(
    database, fetched, schedule, box_score,
):
    workflows.refresh_schedule(league_id=290, season="2026-27")
    boxes, _ = fetched
    other_id = next(game.id for game in schedule.records if game.id != box_score.contest_id)
    boxes.records = [box_score, box_score.model_copy(update={"spectators": 99}),
                     box_score.model_copy(update={"contest_id": other_id})]
    with database() as conn:
        conn.execute("ALTER TABLE games ADD CHECK (spectators <> 99)")

    result = workflows.refresh_game_stats(games=schedule.records)
    assert result.status == "partial"
    assert result.records == [boxes.records[0], boxes.records[2]]
    assert [(failure.record_id, failure.error_type) for failure in result.failures] == [
        (box_score.contest_id, "CheckViolation"),
    ]
    rows = read_rows(database, "games")
    assert len(rows) == len(schedule.records)
    for contest_id in (box_score.contest_id, other_id):
        assert next(row for row in rows if row["contest_id"] == contest_id)[
            "spectators"
        ] == box_score.spectators


@pytest.mark.parametrize("failure", ["missing_game", "sql"])
def test_failed_player_rolls_back_summary_and_all_games_and_later_players_continue(
    database, fetched, player, failure,
):
    workflows.refresh_schedule(league_id=290, season="2026-27")
    workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    before = {table: read_rows(database, table) for table in TABLES}
    games = [game.model_copy(update={"assists": 77}) for game in player.games]
    if failure == "missing_game":
        games[-1] = games[-1].model_copy(update={"kss_live_id": 999999})
    else:
        games[-1] = games[-1].model_copy(update={"assists": 99})
        with database() as conn:
            conn.execute("ALTER TABLE player_game_stats ADD CHECK (assists <> 99)")
    _, players = fetched
    good_before = player.model_copy(update={"player_id": 16})
    bad = player.model_copy(update={"team_name": "Must roll back", "games": games})
    good_after = player.model_copy(update={"player_id": 17})
    players.records = [good_before, bad, good_after]

    result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "partial"
    assert result.records == [good_before, good_after]
    assert len(result.failures) == 1
    assert result.failures[0].record_id == player.player_id
    assert result.failures[0].error_type == (
        "ValueError" if failure == "missing_game" else "CheckViolation"
    )
    assert read_rows(database, "games") == before["games"]
    for table in ("player_season_stats", "player_game_stats"):
        rows = read_rows(database, table)
        assert [row for row in rows if row["player_id"] == player.player_id] == before[table]
        assert {row["player_id"] for row in rows} == {15, 16, 17}


def test_missing_schedule_reports_failure_without_inserting_player(database, fetched):
    result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "failed"
    assert result.records == []
    assert result.failures[0].error_type == "ValueError"
    assert read_rows(database, "player_season_stats") == []
    assert read_rows(database, "player_game_stats") == []


def test_commit_failure_is_reported_and_later_players_continue(database, fetched, player, caplog):
    workflows.refresh_schedule(league_id=290, season="2026-27")
    with database() as conn:
        conn.execute("CREATE TABLE permitted_players (id integer PRIMARY KEY)")
        conn.execute("INSERT INTO permitted_players VALUES (15), (17)")
        # This constraint is checked at commit, after both player writes finish.
        conn.execute(
            "ALTER TABLE player_season_stats ADD FOREIGN KEY (player_id) "
            "REFERENCES permitted_players (id) DEFERRABLE INITIALLY DEFERRED"
        )
    _, players = fetched
    players.records = [player, player.model_copy(update={"player_id": 16}),
                       player.model_copy(update={"player_id": 17})]

    caplog.clear()
    caplog.set_level(logging.INFO, logger="ingestion.logging")
    result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert [record.player_id for record in result.records] == [15, 17]
    assert [(failure.record_id, failure.error_type) for failure in result.failures] == [
        (16, "ForeignKeyViolation"),
    ]
    for table in ("player_season_stats", "player_game_stats"):
        assert {row["player_id"] for row in read_rows(database, table)} == {15, 17}
    assert "status=partial saved=2 failed=1" in caplog.text
    assert "player_id=16" in caplog.text
    assert "error_type=ForeignKeyViolation" in caplog.text
    assert not any(record.exc_info for record in caplog.records)


def test_fetch_failures_preserve_existing_records(database, fetched, schedule, player):
    workflows.refresh_schedule(league_id=290, season="2026-27")
    workflows.refresh_game_stats(games=schedule.records)
    workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    # An older provisional snapshot remains unchanged when its final fetch fails.
    with database() as conn:
        conn.execute("UPDATE games SET status = 'P' WHERE status = 'F'")
    saved = {table: read_rows(database, table) for table in TABLES}
    boxes, players = fetched
    for fetched_result, record_id in ((boxes, boxes.records[0].contest_id),
                                      (players, player.player_id)):
        fetched_result.records = []
        fetched_result.failures = [RecordFailure(record_id, "HTTPError", "Unavailable")]

    box_result = workflows.refresh_game_stats(games=schedule.records)
    player_result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert box_result.status == player_result.status == "failed"
    assert box_result.failures == boxes.failures
    assert player_result.failures == players.failures
    assert {table: read_rows(database, table) for table in TABLES} == saved


@pytest.mark.parametrize("missing_value", ["blank", "missing_cell"])
def test_missing_player_game_stat_preserves_previous_snapshot(
    database, monkeypatch, schedule, missing_value,
):
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    workflows.refresh_schedule(league_id=290, season="2026-27")
    html = (FIXTURES / "kss_player_15.html").read_text(encoding="utf-8")
    leaderboard = (
        '<table class="table-stats"><tbody><tr><td>'
        '<a href="igrac_stat.php?igrac=15">Avdalovic Marko</a>'
        '</td></tr></tbody></table>'
    )
    monkeypatch.setattr(KSSClient, "get_league_player_stats", lambda self: leaderboard)
    monkeypatch.setattr(KSSClient, "get_player_stats", lambda self, player_id: html)
    result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "success"
    saved = {table: read_rows(database, table) for table in TABLES}

    soup = BeautifulSoup(html, "html.parser")
    minutes = soup.select_one("tbody tr").find_all("td", recursive=False)[16]
    if missing_value == "blank":
        minutes.clear()
    else:
        minutes.decompose()
    html = str(soup)
    result = workflows.refresh_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "failed"
    assert result.records == []
    assert [(failure.record_id, failure.error_type) for failure in result.failures] == [
        (15, "ValueError"),
    ]
    assert {table: read_rows(database, table) for table in TABLES} == saved


def test_partial_fetch_persists_valid_records_and_reports_fetch_failure(database, fetched, schedule):
    boxes, players = fetched
    workflows.refresh_schedule(league_id=290, season="2026-27")
    fetch_failure = RecordFailure(999, "HTTPError", "Unavailable")
    boxes.failures.append(fetch_failure)
    players.failures.append(fetch_failure)
    for result in (
        workflows.refresh_game_stats(games=schedule.records),
        workflows.refresh_player_season_stats(league_id=290, season="2026-27"),
    ):
        assert result.status == "partial"
        assert len(result.records) == 1
        assert result.failures == [fetch_failure]


def test_direct_player_refresh_inserts_updates_and_rolls_back_failures(database, monkeypatch, schedule):
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    workflows.refresh_schedule(league_id=290, season="2026-27")
    html = (FIXTURES / "kss_player_15.html").read_text(encoding="utf-8")
    pages = {15: html, 16: html, 17: html}
    calls = []

    def unexpected_leaderboard(self):
        pytest.fail("Direct refresh must not fetch the leaderboard")

    def get_player_stats(self, player_id):
        calls.append(player_id)
        return pages[player_id]

    monkeypatch.setattr(KSSClient, "get_league_player_stats", unexpected_leaderboard)
    monkeypatch.setattr(KSSClient, "get_player_stats", get_player_stats)
    result = workflows.refresh_player_season_stats(
        league_id=290, season="2026-27", player_ids=[15, 16],
    )
    assert result.status == "success"
    assert calls == [15, 16]
    assert [player.player_id for player in result.records] == [15, 16]
    assert {row["player_id"] for row in read_rows(database, "player_season_stats")} == {15, 16}
    assert len(read_rows(database, "player_game_stats")) == 12

    updated = BeautifulSoup(html, "html.parser")
    updated.select_one(".team-meta__name").string = "Updated player (Updated team)"
    updated.select_one("tbody tr").find_all("td", recursive=False)[13].string = "3"
    pages[15] = str(updated)
    calls.clear()
    result = workflows.refresh_player_season_stats(
        league_id=290, season="2026-27", player_ids=[15],
    )
    assert result.status == "success"
    assert calls == [15]
    summaries = read_rows(database, "player_season_stats")
    assert len(summaries) == 2
    assert next(row for row in summaries if row["player_id"] == 15)["team_name"] == "Updated team"
    history = read_rows(database, "player_game_stats")
    assert len(history) == 12
    assert next(row for row in history if row["player_id"] == 15 and row["kss_live_id"] == 2)["assists"] == 3

    before = {table: read_rows(database, table) for table in TABLES}
    updated.select_one(".team-meta__name").string = "Failed player (Must roll back)"
    updated.select_one("tbody tr").find_all("td", recursive=False)[13].string = "99"
    pages[15] = str(updated)
    with database() as conn:
        conn.execute("ALTER TABLE player_game_stats ADD CHECK (assists < 99)")
    calls.clear()
    result = workflows.refresh_player_season_stats(
        league_id=290, season="2026-27", player_ids=[15, 17],
    )
    assert result.status == "partial"
    assert calls == [15, 17]
    assert [player.player_id for player in result.records] == [17]
    assert [(error.record_id, error.error_type) for error in result.failures] == [(15, "CheckViolation")]
    assert read_rows(database, "games") == before["games"]
    for table in ("player_season_stats", "player_game_stats"):
        rows = read_rows(database, table)
        assert [row for row in rows if row["player_id"] in (15, 16)] == before[table]
        assert {row["player_id"] for row in rows} == {15, 16, 17}


def test_real_box_fetch_uses_status_and_does_not_fetch_schedule(
    database, monkeypatch, schedule, box_score,
):
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    workflows.refresh_schedule(league_id=290, season="2026-27")
    completed = next(game for game in schedule.records if game.id == box_score.contest_id)
    unplayed = next(game for game in schedule.records if game.status == GameStatus.UNPLAYED)
    unknown_data = unplayed.model_dump()
    unknown_data["score"] = completed.score
    unknown = Game.model_validate(unknown_data)
    assert unknown.status == GameStatus.UNKNOWN
    calls = []
    connections = []

    def tracked_connect():
        connection = database()
        connections.append(connection)
        return connection

    def get_context_stats(self, contest_id):
        assert len(connections) == 1, "Only the selection connection should have opened"
        assert connections[0].closed, "Selection must close before fetching"
        calls.append(contest_id)
        return (FIXTURES / "dscore_statistics_18328.json").read_bytes()

    def unexpected_schedule(**kwargs):
        pytest.fail("Box-score refresh must not fetch the schedule")

    monkeypatch.setattr(workflows, "fetch_schedule", unexpected_schedule)
    monkeypatch.setattr(workflows, "connect", tracked_connect)
    monkeypatch.setattr(DScoreClient, "get_context_stats", get_context_stats)
    result = workflows.refresh_game_stats(games=[completed, unplayed, unknown])
    assert result.status == "success"
    assert result.records == [box_score]
    assert calls == [completed.id]


def test_previously_saved_final_is_not_fetched(database, monkeypatch, schedule, box_score):
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    workflows.refresh_schedule(league_id=290, season="2026-27")
    with database() as conn:
        save_box_score(conn, box_score)
    saved = read_rows(database, "games")

    def unexpected_fetch(**kwargs):
        pytest.fail("Previously persisted finals must not be fetched again")

    monkeypatch.setattr(workflows, "fetch_game_stats", unexpected_fetch)
    game = next(game for game in schedule.records if game.id == box_score.contest_id)
    result = workflows.refresh_game_stats(games=[game])
    assert result.status == "success"
    assert result.records == result.failures == []
    assert read_rows(database, "games") == saved


@pytest.mark.parametrize("failure", ["fetch", "invalid", "provisional", "write", "commit"])
def test_box_score_sync_retries_failures_and_skips_committed_games(
    database, monkeypatch, schedule, failure,
):
    games = [game for game in schedule.records if game.status == GameStatus.COMPLETED][:2]
    failed_id, good_id = [game.id for game in games]
    monkeypatch.setattr(workflows, "fetch_schedule", lambda **kwargs: schedule)
    workflows.refresh_schedule(league_id=290, season="2026-27")
    with database() as conn:
        if failure == "write":
            conn.execute("ALTER TABLE games ADD CHECK (spectators <> 99)")
        elif failure == "commit":
            conn.execute("CREATE TABLE permitted_spectators (count integer PRIMARY KEY)")
            conn.execute("INSERT INTO permitted_spectators VALUES (100)")
            conn.execute(
                "ALTER TABLE games ADD FOREIGN KEY (spectators) "
                "REFERENCES permitted_spectators (count) DEFERRABLE INITIALLY DEFERRED"
            )

    calls = []
    retry = False

    def get_context_stats(self, contest_id):
        calls.append(contest_id)
        payload = json.loads((FIXTURES / "dscore_statistics_18328.json").read_bytes())
        payload["id"] = contest_id
        if contest_id == failed_id and not retry:
            if failure == "fetch":
                raise httpx.ReadTimeout("Unavailable")
            if failure == "invalid":
                payload["boxscore"]["d_ukupno"]["po"] = "999"
            elif failure == "provisional":
                payload["boxscore"]["status"] = "P"
            elif failure in ("write", "commit"):
                payload["boxscore"]["gledalaca"] = 99
        return payload

    monkeypatch.setattr(DScoreClient, "get_context_stats", get_context_stats)
    result = workflows.refresh_game_stats(games=games)
    assert result.status == "partial"
    assert calls == [failed_id, good_id]
    assert [box.contest_id for box in result.records] == [good_id]
    assert [error.record_id for error in result.failures] == [failed_id]
    rows = {row["contest_id"]: row for row in read_rows(database, "games")}
    assert rows[failed_id]["game_status"] == "completed"
    assert all(rows[failed_id][column] is None for column in ("status", "first_team", "second_team"))
    assert rows[good_id]["status"] == "F"
    assert rows[good_id]["first_team"] is not None
    assert rows[good_id]["second_team"] is not None

    retry = True
    calls.clear()
    workflows.refresh_schedule(league_id=290, season="2026-27")
    result = workflows.refresh_game_stats(games=games)
    assert result.status == "success"
    assert [box.contest_id for box in result.records] == [failed_id]
    assert calls == [failed_id]
    rows = {row["contest_id"]: row for row in read_rows(database, "games")}
    assert rows[failed_id]["status"] == "F"
    assert rows[failed_id]["first_team"] is not None
    assert rows[failed_id]["second_team"] is not None

    calls.clear()
    result = workflows.refresh_game_stats(games=games)
    assert result.status == "success"
    assert result.records == result.failures == []
    assert calls == []


def test_box_score_selection_failure_does_not_fetch(database, monkeypatch, schedule):
    def failed_selection(*args):
        raise psycopg.OperationalError("Selection failed")

    def unexpected_fetch(**kwargs):
        pytest.fail("A failed selection must stop before fetching")

    monkeypatch.setattr(workflows, "get_unsynced_game_ids", failed_selection)
    monkeypatch.setattr(workflows, "fetch_game_stats", unexpected_fetch)
    with pytest.raises(IngestionWorkflowError, match="Box-score selection failed"):
        workflows.refresh_game_stats(games=schedule.records)
