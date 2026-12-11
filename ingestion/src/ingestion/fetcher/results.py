"""Successful records, failure details and status returned by the fetchers."""

from dataclasses import dataclass, field
from typing import Generic, Literal, TypeVar

Record = TypeVar("Record")


@dataclass
class RecordFailure:
    record_id: int # Either the player ID or DScore contest ID
    error_type: str # Exception's class name, e.g. "HTTPError" or "ValidationError", etc.
    message: str # Exception's explanation


@dataclass
class IngestionResult(Generic[Record]):
    """Successful records and failures, each in input order.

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
