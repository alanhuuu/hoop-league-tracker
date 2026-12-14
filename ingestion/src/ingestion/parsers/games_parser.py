"""Parse DScore schedule responses into validated models."""

import json
from typing import Any

from ingestion.fetcher.results import RecordFailure, ScheduleResult
from ingestion.models import Game, League, Score
from ingestion.parsers.teams_parser import parse_team


def _parse_score(data: dict[str, Any]) -> Score:
    """Extract period points using the Score model's source-field aliases."""
    return Score(
        id=data["id"],
        A1=data["A1"],
        A2=data["A2"],
        A3=data["A3"],
        A4=data["A4"],
        B1=data["B1"],
        B2=data["B2"],
        B3=data["B3"],
        B4=data["B4"],
        A_extra=data["A_extra"],
        B_extra=data["B_extra"],
    )


def _parse_game(data: dict[str, Any]) -> Game:
    """Extract one contest and construct its nested team and score models."""
    score = data["score"]
    winner = data["winner"]
    return Game(
        id=data["id"],
        round=data["round"],
        time=data["time"],
        first_team_id=data["first_team_id"],
        second_team_id=data["second_team_id"],
        first_team=parse_team(data["first_team"]),
        second_team=parse_team(data["second_team"]),
        status=data.get("status"),
        score=_parse_score(score) if score is not None else None,
        winner=parse_team(winner) if winner is not None else None,
        kss_live_id=data.get("kss_live_id"),
        genius_match_id=data.get("genius_match_id"),
        is_forfeit=data.get("is_forfeit"),
    )


def parse_schedule(payload: object) -> ScheduleResult:
    """Parse decoded response data or JSON text/bytes.

    Root/league failures raise exceptions because the schedule is unusable.
    Invalid or duplicate contests are reported individually; later games continue.
    """
    if isinstance(payload, (str, bytes, bytearray)):
        payload = json.loads(payload)
    if not isinstance(payload, dict):
        raise TypeError("schedule must be a JSON object")

    league = payload["league"]
    contests = payload["contests"]
    if not isinstance(contests, list):
        raise TypeError("contests must be a JSON array")

    if not isinstance(league, dict):
        raise TypeError("league must be a JSON object")

    result = ScheduleResult(
        league=League(
            id=league["id"],
            name=league["name"],
            type=league["type"],
            kss_live_slug=league.get("kss_live_slug"),
            genius_competition_id=league.get("genius_competition_id"),
        ),
    )
    seen = set()
    for row_number, contest in enumerate(contests, start=1):
        contest_id = contest.get("id") if isinstance(contest, dict) else None
        if type(contest_id) is not int or contest_id <= 0:
            contest_id = None
        try:
            game = _parse_game(contest)
            if game.id in seen:
                raise ValueError("contest IDs must be unique within a schedule")
        except (ValueError, KeyError, TypeError) as exc:
            result.failures.append(RecordFailure(
                contest_id, type(exc).__name__, str(exc), row_number,
            ))
        else:
            seen.add(game.id)
            result.records.append(game)
    return result
