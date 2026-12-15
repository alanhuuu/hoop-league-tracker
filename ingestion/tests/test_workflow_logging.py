"""Verify lifecycle logs against workflow results and transaction boundaries."""

import logging
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import psycopg
import pytest

from ingestion import workflows
from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.parsers.boxscore_parser import parse_box_score
from ingestion.parsers.games_parser import parse_schedule
from ingestion.parsers.players_parser import parse_player_stats


FIXTURES = Path(__file__).parent / "fixtures"
LOGGER = "ingestion.logging"


@pytest.fixture(params=["schedule", "box_scores", "players"])
def flow(request, monkeypatch, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    # Wall-clock changes cannot affect elapsed time; no real sleeps are needed.
    clock = iter([10.0, 12.5])
    monkeypatch.setattr("ingestion.logging.time.monotonic", lambda: next(clock))
    schedule = parse_schedule((FIXTURES / "dscore_schedule.json").read_bytes())
    if request.param == "schedule":
        records = schedule.records[:2]
        fetched = ScheduleResult(league=schedule.league, records=records)
        run = lambda: workflows.refresh_schedule(league_id=290)
        fetch_name, write_name, id_attr = "fetch_schedule", "upsert_schedule", "id"
    elif request.param == "box_scores":
        box = parse_box_score((FIXTURES / "dscore_statistics_18328.json").read_bytes())
        records = [box, box.model_copy(update={"contest_id": 99999})]
        fetched = IngestionResult(records=records)
        run = lambda: workflows.refresh_game_stats(games=schedule.records)
        fetch_name, write_name, id_attr = "fetch_game_stats", "save_box_score", "contest_id"
        monkeypatch.setattr(workflows, "get_unsynced_game_ids", lambda conn, ids: ids)
    else:
        player = parse_player_stats(
            (FIXTURES / "kss_player_15.html").read_text(), 15,
            league_id=290, season="2026-27",
        )
        records = [player, player.model_copy(update={"player_id": 16})]
        fetched = IngestionResult(records=records)
        run = lambda: workflows.refresh_player_season_stats(league_id=290, season="2026-27")
        fetch_name, write_name, id_attr = "fetch_player_season_stats", "upsert_player_game_stats", "player_id"
        monkeypatch.setattr(workflows, "upsert_player_season_stats", Mock())

    fetch = Mock(return_value=fetched)
    write = Mock()
    monkeypatch.setattr(workflows, fetch_name, fetch)
    monkeypatch.setattr(workflows, write_name, write)
    connections = []

    def connect():
        connection = MagicMock()
        connection.__enter__.return_value = connection
        connections.append(connection)
        return connection

    monkeypatch.setattr(workflows, "connect", Mock(side_effect=connect))
    return SimpleNamespace(
        name=request.param, run=run, fetched=fetched, fetch=fetch, write=write,
        records=records, id_attr=id_attr, connections=connections,
    )


def lifecycle(caplog, flow):
    entries = [record for record in caplog.records if record.name == LOGGER]
    workflow_names = {
        "schedule": "schedule_refresh",
        "box_scores": "box_score_refresh",
        "players": "player_season_stats_refresh",
    }
    assert entries[0].getMessage().startswith(f"Synchronization started workflow={workflow_names[flow.name]}")
    summaries = [record for record in entries if "duration_seconds=" in record.getMessage()]
    assert len(summaries) == 1
    summary = summaries[0]
    assert "duration_seconds=2.500" in summary.getMessage()
    if flow.name != "box_scores":
        assert "league_id=290" in summary.getMessage()
    if flow.name == "players":
        assert "season=2026-27" in summary.getMessage()
    for connection in flow.connections:
        connection.close.assert_called_once()
    return summary


@pytest.mark.parametrize("status", ["success", "partial", "failed"])
def test_results_and_individual_failures_are_logged_once(flow, caplog, status):
    if status != "success":
        flow.fetched.failures = [
            RecordFailure(123, "HTTPError", "Unavailable"),
            RecordFailure(None, "ValueError", "Malformed row", row_number=7),
        ]
        flow.fetched.records = flow.records[:1] if status == "partial" else []
    result = flow.run()
    summary = lifecycle(caplog, flow)
    assert result.status == status
    assert f"status={status} saved={len(result.records)} failed={len(result.failures)}" in summary.getMessage()
    assert summary.levelno == {"success": logging.INFO, "partial": logging.WARNING, "failed": logging.ERROR}[status]
    assert not summary.exc_info
    failures = [record.getMessage() for record in caplog.records if "record failed" in record.getMessage()]
    assert len(failures) == len(result.failures)
    if failures:
        id_name = "player_id" if flow.name == "players" else "contest_id"
        assert f"{id_name}=123" in failures[0]
        assert "error_type=HTTPError error=Unavailable" in failures[0]
        assert f"{id_name}=None row_number=7" in failures[1]


def test_empty_run_is_successful_without_claiming_records_were_saved(flow, caplog):
    flow.fetched.records = []
    result = flow.run()
    assert result.records == result.failures == []
    assert "status=success saved=0 failed=0" in lifecycle(caplog, flow).getMessage()
    flow.write.assert_not_called()


@pytest.mark.parametrize("error", [IngestionWorkflowError("Source unavailable"), RuntimeError("Unexpected bug")])
def test_fatal_fetch_exception_is_logged_and_propagated(flow, caplog, error):
    flow.fetch.side_effect = error
    with pytest.raises(type(error)) as raised:
        flow.run()
    assert raised.value is error
    summary = lifecycle(caplog, flow)
    assert "status=failed saved=0 failed=0" in summary.getMessage()
    assert "aborted=true" in summary.getMessage()
    assert summary.exc_info[1] is error
    assert not any("Synchronization completed" in record.getMessage() for record in caplog.records)
    flow.write.assert_not_called()


@pytest.mark.parametrize("at_commit", [False, True])
def test_rolled_back_records_are_not_counted_as_saved(flow, caplog, at_commit):
    error = psycopg.OperationalError("Transaction failed")
    if at_commit:
        def fail_commit(conn, records):
            # Fail the schedule batch or the second individual record at commit.
            if flow.name == "schedule" or records is flow.records[1]:
                flow.connections[-1].__exit__.side_effect = error
        flow.write.side_effect = fail_commit
    else:
        flow.write.side_effect = error if flow.name == "schedule" else [None, error]

    if flow.name == "schedule":
        with pytest.raises(IngestionWorkflowError):
            flow.run()
        expected = "status=failed saved=0 failed=2"
        failed_ids = [record.id for record in flow.records]
    else:
        result = flow.run()
        assert result.records == flow.records[:1]
        assert result.failures[0].record_id == getattr(flow.records[1], flow.id_attr)
        expected = "status=partial saved=1 failed=1"
        failed_ids = [getattr(flow.records[1], flow.id_attr)]
    summary = lifecycle(caplog, flow)
    assert expected in summary.getMessage()
    failures = [record.getMessage() for record in caplog.records if "record failed" in record.getMessage()]
    id_name = "player_id" if flow.name == "players" else "contest_id"
    assert len(failures) == len(failed_ids)
    assert all(f"{id_name}={record_id}" in message for record_id, message in zip(failed_ids, failures))
    # Workflow logging does not mutate the fetcher's result into saved successes.
    assert flow.fetched.records == flow.records
    assert flow.fetched.failures == []


def test_unexpected_write_failure_preserves_prior_commit_counts_and_ids(flow, caplog):
    error = RuntimeError("Unexpected write failure")
    flow.write.side_effect = error if flow.name == "schedule" else [None, error]
    with pytest.raises(RuntimeError) as raised:
        flow.run()
    assert raised.value is error
    summary = lifecycle(caplog, flow)
    counts = "saved=0 failed=2" if flow.name == "schedule" else "saved=1 failed=1"
    assert f"status=failed {counts}" in summary.getMessage()
    assert "aborted=true" in summary.getMessage()
    assert sum(record.exc_info is not None for record in caplog.records) == 1


def test_interrupted_workflow_is_never_reported_as_success(flow, caplog):
    flow.fetch.side_effect = KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):
        flow.run()
    summary = lifecycle(caplog, flow)
    assert "status=interrupted saved=0 failed=0" in summary.getMessage()
    assert summary.levelno == logging.WARNING
    assert not summary.exc_info


def test_console_configuration_is_idempotent_and_includes_context():
    result = subprocess.run(
        [sys.executable, "-c", """
import logging
from ingestion.logging import configure_logging
configure_logging()
handlers = logging.getLogger().handlers[:]
configure_logging()
assert logging.getLogger().handlers == handlers
logging.getLogger('ingestion.workflows').info('Test synchronization')
"""], capture_output=True, text=True, check=True,
    )
    assert result.stdout == ""
    assert result.stderr.count("Test synchronization") == 1
    assert "INFO ingestion.workflows Test synchronization" in result.stderr
    assert result.stderr[:4].isdigit()  # Timestamp precedes level and module.


def test_console_configuration_preserves_host_handlers_and_level():
    subprocess.run(
        [sys.executable, "-c", """
import logging
from ingestion.logging import configure_logging
handler = logging.NullHandler()
logging.getLogger().addHandler(handler)
logging.getLogger().setLevel(logging.DEBUG)
configure_logging()
assert logging.getLogger().handlers == [handler]
assert logging.getLogger().level == logging.DEBUG
"""], check=True,
    )
