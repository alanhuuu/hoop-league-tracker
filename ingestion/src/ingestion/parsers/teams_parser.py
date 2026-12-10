"""Team data parser."""

from typing import Any

from ingestion.models import Team


def parse_team(data: dict[str, Any]) -> Team:
    """Extract a team from a DScore contest's team or winner object."""
    return Team(
        id=data["id"],
        name=data["name"],
        logo=data.get("logo"),
    )
