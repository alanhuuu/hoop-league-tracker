"""Small, sequential local scheduler for the supported 2026–27 KLS sources."""

import argparse
import fcntl
import logging
import math
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from ingestion.http_client import paced_requests
from ingestion.models import Game, GameStatus
from ingestion.workflows import (
    refresh_game_stats,
    refresh_player_season_stats,
    refresh_schedule,
)


LEAGUE_ID = 290
SEASON = "2026-27"
SCHEDULE_INTERVAL = timedelta(days=1) # Schedule refresh interval
GAME_DELAY = timedelta(hours=2) # Start frequent game checks two hours after scheduled tipoff
GAME_WINDOW = timedelta(hours=12) # Stop frequent game checks twelve hours after scheduled tipoff
PLAYER_FOLLOWUP = timedelta(days=1) # Refresh player stats again after detecting newly completed games
PLAYER_INTERVAL = timedelta(days=7) # Routine player stats refresh interval
LOG = logging.getLogger(__name__)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def log_result(stage, result) -> None:
    LOG.info("%s: %s; %d saved; %d failures", stage, result.status,
             len(result.records), len(result.failures))
    for failure in result.failures:
        LOG.warning("%s: record %s: %s: %s", stage, failure.record_id,
                    failure.error_type, failure.message)


class Scheduler:
    """Keep only timing state in memory; persisted finals are skipped by workflows.

    The loop calls tick sequentially, once per poll interval. Failed schedules
    block dependent work for that tick. Partial schedules allow their valid,
    committed records through and retain cached fixtures omitted by the source.
    """

    def __init__(self, poll_seconds: float = 1800):
        if not math.isfinite(poll_seconds) or not 0.001 <= poll_seconds <= 86400:
            raise ValueError("poll_seconds must be between 0.001 and 86400")
        self.poll_interval = timedelta(seconds=poll_seconds) # How long to wait between ticks
        self.games: dict[int, Game] = {} # Cached games retrieved from DScore
        self.finished_ids: set[int] = set() # Games whose final box scores are considered successfully saved
        self.completed_ids: set[int] = set() # Games that the scheduler has already observed as completed
        self.next_schedule = datetime.min.replace(tzinfo=timezone.utc) # When the next routine schedule refresh is due
        self.next_players = self.next_schedule # When the next routine or retry player refresh is due
        self.player_followups: set[datetime] = set() # Scheduled follow-up player refresh times
        self.player_retry_until: datetime | None = None # Deadline for frequent player-refresh retries
        self.player_retry_ids: list[int] | None = None # None means player discovery is needed

    # A tick represents one interation of the scheduler decision-making process loop
    def tick(self) -> None:
        now = utc_now()
        
        # Any active games that are not finished and within the fetch window?
        active = any(
            game.status != GameStatus.POSTPONED
            and game.id not in self.finished_ids
            and GAME_DELAY <= now - game.time < GAME_WINDOW
            for game in self.games.values()
        )

        # Any players due for a follow-up fetch?
        players_due = now >= self.next_players or any(
            due <= now for due in self.player_followups
        )
        
        # If schedule isn't due, there aren't any active games, and player stats aren't due, then there is no reason to perform ingestion
        if now < self.next_schedule and not active and not players_due:
            return

        try:
            schedule = refresh_schedule(league_id=LEAGUE_ID)
            log_result("schedule", schedule)
            if schedule.league.id != LEAGUE_ID:
                raise ValueError("Schedule returned an unexpected league")
            if not schedule.records:
                raise ValueError("Schedule has no valid records")
        except Exception:
            LOG.exception("Schedule refresh failed; retrying on the next tick")
            return

        self.next_schedule = now + SCHEDULE_INTERVAL
        self.games.update((game.id, game) for game in schedule.records)
        completed = {game.id for game in schedule.records if game.status == GameStatus.COMPLETED}
        if completed - self.completed_ids:
            self.next_players = now # Schedule an immediate player stats refresh
            self.player_followups.add(now + PLAYER_FOLLOWUP) # Schedule another follow up the day after
            self.player_retry_until = None
            self.player_retry_ids = None
        self.completed_ids.update(completed)

        try:
            boxes = refresh_game_stats(games=schedule.records)
            log_result("box scores", boxes)
            # A completed game without a failure was saved now or skipped
            # because its final box score was already committed by an earlier run.
            if all(failure.record_id is not None for failure in boxes.failures):
                self.finished_ids.update(
                    completed - {failure.record_id for failure in boxes.failures}
                )
        except Exception:
            LOG.exception("Box-score refresh failed; future ticks will continue")

        followup_due = any(due <= now for due in self.player_followups)
        if now < self.next_players and not followup_due:
            return
        if followup_due:
            self.player_retry_ids = None
        self.player_followups = {due for due in self.player_followups if due > now}
        try:
            if self.player_retry_ids is None:
                players = refresh_player_season_stats(league_id=LEAGUE_ID, season=SEASON)
            else:
                players = refresh_player_season_stats(
                    league_id=LEAGUE_ID, season=SEASON, player_ids=self.player_retry_ids,
                )
            log_result("players", players)
            if players.failures:
                # Missing IDs require rediscovery; otherwise retry only failed players.
                self.player_retry_ids = (
                    sorted({failure.record_id for failure in players.failures})
                    if all(failure.record_id is not None for failure in players.failures)
                    else None
                )
            if players.failures or not players.records:
                raise ValueError("Player refresh was incomplete or empty")
        except Exception:
            LOG.exception("Player refresh failed; retaining a future retry")
            if self.player_retry_until is None:
                self.player_retry_until = now + GAME_WINDOW
            # Bound frequent retries; persistent failures fall back to daily checks.
            interval = self.poll_interval if now < self.player_retry_until else SCHEDULE_INTERVAL
            self.next_players = now + interval
        else:
            self.next_players = now + PLAYER_INTERVAL
            self.player_retry_until = None
            self.player_retry_ids = None


@contextmanager
def scheduler_lock(path: Path):
    """Hold a POSIX process lock, released by the OS even after a crash.

    Keep the file after unlocking: unlinking it can let processes lock different
    inodes at the same path and run concurrently.
    """
    with path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("Another ingestion scheduler is already running") from exc
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def run_forever(scheduler: Scheduler) -> None:
    """Wait after each tick; long runs never overlap or queue missed ticks."""
    while True:
        try:
            scheduler.tick()
        except Exception:
            LOG.exception("Unexpected scheduler failure; continuing on the next tick")
        time.sleep(scheduler.poll_interval.total_seconds())


def positive_seconds(value: str) -> float:
    seconds = float(value)
    if not math.isfinite(seconds) or not 0.001 <= seconds <= 86400:
        raise argparse.ArgumentTypeError("must be between 0.001 and 86400 seconds")
    return seconds


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--poll-seconds", type=positive_seconds, default=1800,
                        help="seconds between checks (default: %(default)s)")
    parser.add_argument("--request-interval", type=positive_seconds, default=1.5,
                        help="minimum seconds between HTTP attempts (default: %(default)s)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    lock_path = Path(tempfile.gettempdir()) / "courtside-ingestion-290.lock"
    try:
        with scheduler_lock(lock_path), paced_requests(args.request_interval):
            LOG.info("Starting KLS scheduler; checking every %s seconds", args.poll_seconds)
            run_forever(Scheduler(args.poll_seconds))
    except KeyboardInterrupt:
        LOG.info("Scheduler stopped")
        return 130
    except (OSError, RuntimeError) as exc:
        LOG.error("%s", exc)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
