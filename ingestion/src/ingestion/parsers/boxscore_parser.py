"""Parse DScore game details and team totals, ignoring individual player rows."""

import json

from ingestion.models import GameBoxScore


def parse_box_score(payload: object) -> GameBoxScore:
    """Accept decoded response data or JSON text/bytes."""
    if isinstance(payload, (str, bytes, bytearray)):
        payload = json.loads(payload)
    if not isinstance(payload, dict):
        raise TypeError("contest statistics must be a JSON object")

    box_score = payload["boxscore"]
    if not isinstance(box_score, dict):
        raise TypeError("boxscore must be a JSON object")

    return GameBoxScore.model_validate(
        {
            **box_score,
            "contest_id": payload["id"],
            "first_team": {
                key[2:]: value for key, value in box_score.items() if key.startswith("d_")
            },
            "second_team": {
                key[2:]: value for key, value in box_score.items() if key.startswith("g_")
            },
        }
    )
