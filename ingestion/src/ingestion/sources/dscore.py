"""Client for DScore's public JSON endpoints."""

from typing import Any

from ingestion.http_client import get_json


_BASE_URL = "https://new-api.dscore.live"


class DScoreClient:
    """Fetch raw DScore data using the shared HTTP client."""

    def get_schedule(self, league_id: int) -> Any:
        """Return the league's full schedule response."""
        return get_json(f"{_BASE_URL}/leagues/{league_id}/public-schedule")

    def get_context_stats(self, contest_id: int) -> Any:
        """Return the contest's full context and statistics response."""
        return get_json(f"{_BASE_URL}/contests/{contest_id}/statistics")
