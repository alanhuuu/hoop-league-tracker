"""Keep historical schedule fixture classifications independent of the test date."""

from datetime import datetime, timezone

import pytest

from ingestion import models


@pytest.fixture(autouse=True)
def schedule_clock(monkeypatch, request):
    # Live tests must classify against the real clock. Saved fixtures precede
    # their first unscored game on December 9, 2026.
    if request.node.get_closest_marker("live") or request.module.__name__.endswith("test_live_ingestion"):
        return
    monkeypatch.setattr(models, "_utc_now", lambda: datetime(2026, 12, 8, tzinfo=timezone.utc))
