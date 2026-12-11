"""Successful records, failure details and status returned by the fetchers."""

from dataclasses import dataclass, field
from typing import Generic, Literal, TypeVar

from ingestion.models import Game, League

Record = TypeVar("Record")


@dataclass
class RecordFailure:
    record_id: int | None # Player or contest ID; None if no valid ID was available
    error_type: str # Exception's class name, e.g. "HTTPError" or "ValidationError", etc.
    message: str # Exception's explanation
    row_number: int | None = None # One-based source row/entry, when applicable


@dataclass
class IngestionResult(Generic[Record]):
    """Successful records in input order, alongside explicit failure details.

    Empty input is successful; failing every attempted record is failed.
    Callers must check status before treating a run as fully successful.
    """

    records: list[Record] = field(default_factory=list)
    failures: list[RecordFailure] = field(default_factory=list)

    @property
    def status(self) -> Literal["success", "partial", "failed"]:
        if not self.failures:
            return "success"
        return "partial" if self.records else "failed"


@dataclass(kw_only=True)
class ScheduleResult(IngestionResult[Game]):
    """Parsed schedule games and failures, retaining the league metadata."""

    league: League
