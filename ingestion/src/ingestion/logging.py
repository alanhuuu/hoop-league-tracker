"""Console logging and lifecycle summaries for ingestion refresh workflows."""

import logging
import time
from contextlib import contextmanager

from ingestion.fetcher.results import IngestionResult


LOG = logging.getLogger(__name__)


def configure_logging() -> None:
    """Configure stderr once, preserving logging configured by a host application."""
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )


def _log_failures(workflow: str, league_and_season: str, id_name: str, result: IngestionResult) -> None:
    for failure in result.failures:
        LOG.warning(
            "Synchronization record failed workflow=%s %s %s=%s row_number=%s error_type=%s error=%s",
            workflow, league_and_season, id_name, failure.record_id, failure.row_number,
            failure.error_type, failure.message,
        )


@contextmanager
def log_sync(workflow: str, result: IngestionResult, *, id_name: str, league_and_season: str = ""):
    """Log committed successes and known failures, including on an aborted run.

    The caller updates result only after commit. Exceptions are logged here once
    and re-raised. An aborted run's counts exclude records it never processed.
    """
    start_time = time.monotonic()
    LOG.info("Synchronization started workflow=%s %s", workflow, league_and_season)
    try:
        yield
    except BaseException as exc: # BaseException also catches KeyboardInterrupt and SystemExit
        _log_failures(workflow, league_and_season, id_name, result)
        interrupted = not isinstance(exc, Exception)
        LOG.log( # Dynamically specify the severity level
            logging.WARNING if interrupted else logging.ERROR,
            "Synchronization ended workflow=%s %s status=%s saved=%d failed=%d duration_seconds=%.3f aborted=true error_type=%s error=%s",
            workflow, league_and_season, "interrupted" if interrupted else "failed",
            len(result.records), len(result.failures), time.monotonic() - start_time,
            type(exc).__name__, exc, exc_info=not interrupted,
        )
        raise
    else: # Just because no exception was raised doesn't mean the run was fully successful; failures may have been recorded.
        _log_failures(workflow, league_and_season, id_name, result)
        levels = {
            "success": logging.INFO,
            "partial": logging.WARNING,
            "failed": logging.ERROR
        }
        level = levels[result.status]
        
        LOG.log(
            level,
            "Synchronization completed workflow=%s %s status=%s saved=%d failed=%d duration_seconds=%.3f",
            workflow, league_and_season, result.status, len(result.records), len(result.failures),
            time.monotonic() - start_time,
        )
