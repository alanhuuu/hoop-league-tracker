"""Verify scheduling policy without fetching live sources or writing app data."""

import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ingestion import scheduler
from ingestion.fetcher.results import IngestionResult, RecordFailure, ScheduleResult
from ingestion.models import GameStatus
from ingestion.parsers.games_parser import parse_schedule


NOW = datetime(2026, 12, 14, tzinfo=timezone.utc)
FAILURE = RecordFailure(18328, "HTTPError", "temporarily unavailable")


@pytest.fixture
def env(monkeypatch):
    parsed = parse_schedule((Path(__file__).parent / "fixtures/dscore_schedule.json").read_bytes())
    completed = parsed.records[0]
    future = completed.model_copy(update={
        "time": NOW + timedelta(days=3), "status": GameStatus.UNPLAYED,
        "score": None, "winner": None,
    })
    result = ScheduleResult(league=parsed.league, records=[future])
    schedule = Mock(return_value=result)
    boxes = Mock(return_value=IngestionResult())  # Already saved finals are skipped.
    players = Mock(return_value=IngestionResult(records=[object()]))
    calls = Mock()
    for name, mock in (("schedule", schedule), ("boxes", boxes), ("players", players)):
        calls.attach_mock(mock, name)
    monkeypatch.setattr(scheduler, "refresh_schedule", schedule)
    monkeypatch.setattr(scheduler, "refresh_game_stats", boxes)
    monkeypatch.setattr(scheduler, "refresh_player_season_stats", players)
    clock = [NOW]
    monkeypatch.setattr(scheduler, "utc_now", lambda: clock[0])
    runner = scheduler.Scheduler()

    def tick(hours=0):
        clock[0] = NOW + timedelta(hours=hours)
        runner.tick()

    return SimpleNamespace(runner=runner, tick=tick, clock=clock, result=result,
                           schedule=schedule, boxes=boxes, players=players,
                           calls=calls, completed=completed, future=future)


def test_startup_order_and_quiet_days(env):
    env.tick()
    assert [call[0] for call in env.calls.mock_calls] == ["schedule", "boxes", "players"]
    env.schedule.assert_called_once_with(league_id=290, season="2026-27")
    env.boxes.assert_called_once_with(games=[env.future])
    env.players.assert_called_once_with(league_id=290, season="2026-27")
    for hours in (0.5, 6, 12, 23.5):
        env.tick(hours)
    assert env.schedule.call_count == env.players.call_count == 1
    env.tick(24)
    assert env.schedule.call_count == 2
    assert env.players.call_count == 1


def test_checks_start_two_hours_after_tipoff_and_stop_at_twelve_hours(env):
    env.result.records = [env.future.model_copy(update={"time": NOW})]
    env.tick()
    env.tick(1.999)
    assert env.schedule.call_count == 1
    for hours in (2, 2.5, 11.5):
        env.tick(hours)
    assert env.schedule.call_count == 4
    env.tick(12)
    env.tick(23.5)
    assert env.schedule.call_count == 4
    env.tick(35.5)  # Daily fallback still checks missing/delayed results.
    assert env.schedule.call_count == 5


def test_new_final_refreshes_players_and_stops_fast_checks(env):
    kickoff = NOW + timedelta(hours=1)
    env.result.records = [env.future.model_copy(update={"time": kickoff})]
    env.tick()
    env.result.records = [env.completed.model_copy(update={"time": kickoff})]
    env.tick(3)
    assert env.players.call_count == 2
    env.tick(3.5)
    assert env.schedule.call_count == 2
    env.tick(26.5)
    assert env.players.call_count == 2
    env.tick(27)
    assert env.players.call_count == 3  # Follow-up 24h after observing the final.


def test_each_completion_batch_keeps_its_next_day_followup(env):
    first = env.future.model_copy(update={"time": NOW + timedelta(hours=1)})
    second = env.future.model_copy(update={"id": 99999, "time": NOW + timedelta(hours=6)})
    env.result.records = [first, second]
    env.tick()
    first = env.completed.model_copy(update={"time": first.time})
    env.result.records = [first, second]
    env.tick(3)
    env.result.records = [first, env.completed.model_copy(update={"id": second.id, "time": second.time})]
    env.tick(8)
    assert env.players.call_count == 3
    env.tick(27)
    env.tick(32)
    assert env.players.call_count == 5


def test_weekly_player_refresh_includes_schedule_first(env):
    env.result.records = [env.future.model_copy(update={"time": NOW + timedelta(days=30)})]
    env.tick()
    env.calls.reset_mock()
    env.tick(7 * 24 - 0.5)
    assert env.players.call_count == 0
    env.calls.reset_mock()
    env.tick(7 * 24)
    assert [call[0] for call in env.calls.mock_calls] == ["schedule", "boxes", "players"]


@pytest.mark.parametrize("status", [GameStatus.POSTPONED, GameStatus.UNKNOWN])
def test_postponed_games_skip_fast_checks_and_unknown_games_are_bounded(env, status):
    env.result.records = [env.future.model_copy(update={"time": NOW, "status": status})]
    env.tick()
    env.tick(2)
    assert env.schedule.call_count == (1 if status == GameStatus.POSTPONED else 2)
    before = env.schedule.call_count
    env.tick(12)
    assert env.schedule.call_count == before


def test_rescheduling_moves_the_check_window(env):
    env.result.records = [env.future.model_copy(update={"time": NOW + timedelta(hours=1)})]
    env.tick()
    # At the original expected finish, the source moves tip-off to tomorrow.
    env.result.records = [env.future.model_copy(update={"time": NOW + timedelta(hours=25)})]
    env.tick(3)
    env.tick(3.5)
    env.tick(26.5)
    assert env.schedule.call_count == 2
    env.tick(27)
    assert env.schedule.call_count == 3


@pytest.mark.parametrize("failure", [RuntimeError("database unavailable"), "empty", "invalid"])
def test_failed_schedule_blocks_dependents_and_next_tick_recovers(env, failure):
    if isinstance(failure, Exception):
        env.schedule.side_effect = failure
    else:
        env.result.records = []
        if failure == "invalid":
            env.result.failures = [FAILURE]
    env.tick()
    env.boxes.assert_not_called()
    env.players.assert_not_called()
    env.schedule.side_effect = None
    env.result.records = [env.future]
    env.result.failures = []
    env.tick(0.5)
    env.boxes.assert_called_once()
    env.players.assert_called_once()


def test_partial_schedule_processes_valid_records_and_retains_cached_fixture(env):
    active = env.future.model_copy(update={"time": NOW})
    other = env.future.model_copy(update={"id": 99999})
    env.result.records = [active, other]
    env.tick()
    env.result.records = [other]
    env.result.failures = [FAILURE]
    env.tick(2)
    env.boxes.assert_called_with(games=[other])
    env.tick(2.5)
    assert env.schedule.call_count == 3  # Missing active fixture is still checked.


@pytest.mark.parametrize("raises", [False, True])
def test_box_failure_keeps_fast_retries_and_does_not_block_players(env, raises):
    kickoff = NOW + timedelta(hours=1)
    env.result.records = [env.future.model_copy(update={"time": kickoff})]
    env.tick()
    env.result.records = [env.completed.model_copy(update={"time": kickoff})]
    if raises:
        env.boxes.side_effect = RuntimeError("selection failed")
    else:
        env.boxes.return_value = IngestionResult(failures=[FAILURE])
    env.tick(3)
    assert env.players.call_count == 2
    env.tick(3.5)
    assert env.schedule.call_count == 3
    env.boxes.side_effect = None
    env.boxes.return_value = IngestionResult(records=[object()])
    env.tick(4)
    env.tick(4.5)
    assert env.schedule.call_count == 4


@pytest.mark.parametrize("failure", ["exception", "partial", "failed", "empty"])
def test_player_failures_retry_then_recover(env, failure):
    if failure == "exception":
        env.players.side_effect = RuntimeError("KSS unavailable")
    else:
        env.players.return_value = IngestionResult(
            records=[object()] if failure == "partial" else [],
            failures=[] if failure == "empty" else [FAILURE],
        )
    env.tick()
    env.tick(0.5)
    assert env.players.call_count == 2
    if failure in ("partial", "failed"):
        env.players.assert_called_with(
            league_id=290, season="2026-27", player_ids=[FAILURE.record_id],
        )
    else:
        env.players.assert_called_with(league_id=290, season="2026-27")
    env.players.side_effect = None
    env.players.return_value = IngestionResult(records=[object()])
    env.tick(1)
    env.tick(1.5)
    assert env.players.call_count == 3


@pytest.mark.parametrize("status", ["partial", "failed", "empty"])
def test_incomplete_player_results_schedule_retry_without_exception_logs(env, caplog, status):
    env.players.return_value = IngestionResult(
        records=[object()] if status == "partial" else [],
        failures=[] if status == "empty" else [FAILURE],
    )
    env.tick()
    assert env.runner.next_players == NOW + env.runner.poll_interval
    assert "retaining a future retry" in caplog.text
    assert not any(record.exc_info for record in caplog.records)


def test_player_retries_shrink_to_remaining_failures_then_resume_full_refreshes(env):
    other = RecordFailure(99999, "ValueError", "invalid player stats")
    env.players.side_effect = [
        IngestionResult(records=[object()], failures=[FAILURE, other, FAILURE]),
        IngestionResult(records=[object()], failures=[other]),
        IngestionResult(records=[object()]),
        IngestionResult(records=[object()]),
    ]
    env.tick()
    env.tick(0.5)
    env.players.assert_called_with(
        league_id=290, season="2026-27", player_ids=[18328, 99999],
    )
    env.tick(1)
    env.players.assert_called_with(
        league_id=290, season="2026-27", player_ids=[99999],
    )
    env.tick(1.5)
    assert env.players.call_count == 3
    env.tick(1 + 7 * 24)
    env.players.assert_called_with(league_id=290, season="2026-27")
    assert env.players.call_count == 4


def test_targeted_player_retry_keeps_ids_when_workflow_raises(env):
    env.players.side_effect = [
        IngestionResult(failures=[FAILURE]),
        RuntimeError("database unavailable"),
        IngestionResult(records=[object()]),
    ]
    env.tick()
    for hours in (0.5, 1):
        env.tick(hours)
        env.players.assert_called_with(
            league_id=290, season="2026-27", player_ids=[FAILURE.record_id],
        )


@pytest.mark.parametrize("include_known_failure", [False, True])
def test_player_failure_without_id_retries_discovery(env, include_known_failure):
    failures = [RecordFailure(None, "ValueError", "invalid leaderboard row")]
    if include_known_failure:
        failures.append(FAILURE)
    env.players.return_value = IngestionResult(records=[object()], failures=failures)
    env.tick()
    env.tick(0.5)
    env.players.assert_called_with(league_id=290, season="2026-27")
    assert env.players.call_count == 2


@pytest.mark.parametrize("trigger", ["completion", "followup"])
def test_new_player_refresh_includes_everyone_despite_pending_retry(env, trigger):
    if trigger == "followup":
        env.result.records = [env.completed]
    env.players.return_value = IngestionResult(failures=[FAILURE])
    env.tick()
    if trigger == "completion":
        env.result.records = [env.completed]
    env.tick(0.5 if trigger == "completion" else 24)
    env.players.assert_called_with(league_id=290, season="2026-27")
    assert env.players.call_count == 2


def test_player_frequent_retries_end_after_twelve_hours(env):
    env.result.records = [env.future.model_copy(update={"time": NOW + timedelta(days=30)})]
    env.players.return_value = IngestionResult(failures=[FAILURE])
    env.tick()
    env.tick(12)
    assert env.players.call_count == 2
    env.tick(12.5)
    env.tick(24)
    assert env.players.call_count == 2
    env.tick(36)
    assert env.players.call_count == 3


def test_schedule_failure_during_active_window_is_retried(env):
    env.result.records = [env.future.model_copy(update={"time": NOW})]
    env.tick()
    env.schedule.side_effect = RuntimeError("network error")
    env.tick(2)
    env.schedule.side_effect = None
    env.tick(2.5)
    assert env.schedule.call_count == 3


def test_lock_excludes_another_process_and_releases_after_failure(tmp_path):
    path = tmp_path / "scheduler.lock"
    command = [sys.executable, "-c", (
        "from pathlib import Path; from ingestion.scheduler import scheduler_lock; "
        "\nwith scheduler_lock(Path(__import__('sys').argv[1])): pass"
    ), str(path)]
    with pytest.raises(ValueError):
        with scheduler.scheduler_lock(path):
            contender = subprocess.run(command, capture_output=True, text=True)
            assert contender.returncode != 0
            assert "already running" in contender.stderr
            raise ValueError("simulate failure")
    assert subprocess.run(command, capture_output=True).returncode == 0
    assert path.exists()


def test_automatic_execution_with_short_intervals_survives_a_failure(monkeypatch, env):
    # Real 10ms waits exercise the automatic loop; no live HTTP or database work.
    env.runner.poll_interval = timedelta(seconds=0.01)
    env.schedule.side_effect = [RuntimeError("temporary failure"), env.result, env.result]
    real_tick = env.runner.tick
    starts = []

    def tick():
        starts.append(time.monotonic())
        if len(starts) == 4:
            raise KeyboardInterrupt
        env.clock[0] += timedelta(days=1)
        real_tick()

    monkeypatch.setattr(env.runner, "tick", tick)
    with pytest.raises(KeyboardInterrupt):
        scheduler.run_forever(env.runner)
    assert env.schedule.call_count == 3
    assert env.boxes.call_count == 2
    assert env.players.call_count == 1
    assert all(later - earlier >= 0.009 for earlier, later in zip(starts, starts[1:]))


def test_unexpected_tick_error_does_not_stop_loop(monkeypatch):
    runner = Mock(poll_interval=timedelta(seconds=0.001))
    runner.tick.side_effect = [RuntimeError("bug"), KeyboardInterrupt]
    with pytest.raises(KeyboardInterrupt):
        scheduler.run_forever(runner)
    assert runner.tick.call_count == 2


@pytest.mark.parametrize("value", ["0", "-1", "nan", "inf", "nonsense", "1e-10", "1e100"])
def test_cli_rejects_invalid_intervals(value):
    with pytest.raises(SystemExit) as error:
        scheduler.main(["--poll-seconds", value])
    assert error.value.code == 2


def test_cli_uses_pacing_and_releases_lock_on_interrupt(monkeypatch, tmp_path):
    from ingestion import http_client

    monkeypatch.setattr(scheduler.tempfile, "gettempdir", lambda: str(tmp_path))

    def run(runner):
        assert runner.poll_interval == timedelta(seconds=0.01)
        assert http_client._request_interval == 1.5
        raise KeyboardInterrupt

    monkeypatch.setattr(scheduler, "run_forever", run)
    assert scheduler.main(["--poll-seconds", "0.01"]) == 130
    assert http_client._request_interval == 0
    with scheduler.scheduler_lock(tmp_path / "courtside-ingestion-290.lock"):
        assert scheduler.main([]) == 1
