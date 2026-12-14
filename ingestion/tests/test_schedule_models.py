"""Schedule validation against a full DScore response and malformed variants."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from pydantic import ValidationError

from ingestion.models import Game, GameStatus, LeagueSchedule


@pytest.fixture
def payload() -> dict:
    # Full public-schedule response, including metadata ignored by the models.
    path = Path(__file__).parent / "fixtures" / "dscore_schedule.json"
    return json.loads(path.read_text())


def test_parse_schedule_components(payload: dict) -> None:
    schedule = LeagueSchedule.model_validate(payload)
    assert len(schedule.contests) == 132
    assert schedule.league.id == 290
    assert schedule.league.type == 0
    contest = schedule.contests[0]
    assert contest.first_team.id == contest.first_team_id == 4851
    assert contest.second_team.id == contest.second_team_id == 4854
    assert contest.time == datetime(2026, 10, 31, 13, tzinfo=timezone.utc)
    assert contest.kss_live_id == 5
    assert contest.genius_match_id is None
    assert contest.score.first_team_q1 == 16
    assert contest.score.first_team_total_pts == 61
    assert contest.score.second_team_total_pts == 77
    assert contest.winner.id == 4854
    assert contest.status is GameStatus.COMPLETED


def test_null_overtime_and_unconfirmed_midnight_are_preserved(payload: dict) -> None:
    schedule = LeagueSchedule.model_validate(payload)
    score = next(contest for contest in schedule.contests if contest.id == 18333).score
    assert score.first_team_overtime is None
    assert score.second_team_overtime is None
    assert (score.first_team_total_pts, score.second_team_total_pts) == (86, 69)
    upcoming = next(contest for contest in schedule.contests if contest.id == 18361)
    assert upcoming.score is None
    assert upcoming.winner is None
    assert upcoming.time.hour == upcoming.time.minute == upcoming.time.second == 0


@pytest.mark.parametrize(
    ("has_score", "has_winner", "expected"),
    [
        (True, True, GameStatus.COMPLETED),
        (False, False, GameStatus.UNKNOWN),
        (True, False, GameStatus.UNKNOWN),
        (False, True, GameStatus.UNKNOWN),
    ],
)
def test_status_uses_results_instead_of_source_status(
    payload: dict, has_score: bool, has_winner: bool, expected: GameStatus
) -> None:
    contest = payload["contests"][0]
    if not has_score:
        contest["score"] = None
    if not has_winner:
        contest["winner"] = None

    game = Game.model_validate(contest)

    assert game.status is expected
    assert game.model_dump(mode="json")["status"] == expected.value
    assert contest["status"] == "scheduled"


@pytest.mark.parametrize("days_from_fixture, expected", [
    (-1, GameStatus.UNPLAYED),
    (0, GameStatus.UNKNOWN),
    (1, GameStatus.UNKNOWN),
])
def test_unscored_fixtures_are_classified_relative_to_their_time(payload, days_from_fixture, expected):
    contest = payload["contests"][0]
    contest.update(score=None, winner=None)
    fixture_time = datetime.fromisoformat(contest["time"].replace("Z", "+00:00"))
    now = fixture_time + timedelta(days=days_from_fixture)
    assert Game.model_validate(contest, context={"now": now}).status is expected


def test_time_comparison_uses_instants_across_timezones(payload):
    contest = payload["contests"][0]
    contest.update(score=None, winner=None, time="2026-12-12T17:00:00+01:00")
    now = datetime(2026, 12, 12, 16, tzinfo=timezone.utc)
    assert Game.model_validate(contest, context={"now": now}).status is GameStatus.UNKNOWN
    assert Game.model_validate(contest, context={"now": now - timedelta(seconds=1)}).status is GameStatus.UNPLAYED


@pytest.mark.parametrize("year", [2025, 2100])
def test_explicit_postponement_is_preserved_before_and_after_fixture_time(payload, year):
    contest = payload["contests"][0]
    contest.update(status="postponed", score=None, winner=None)
    now = datetime(year, 1, 1, tzinfo=timezone.utc)
    game = Game.model_validate(contest, context={"now": now})
    assert game.status is GameStatus.POSTPONED
    assert game.score is game.winner is None
    assert game.time == datetime.fromisoformat(contest["time"].replace("Z", "+00:00"))


@pytest.mark.parametrize("has_score, has_winner", [(True, False), (False, True), (True, True)])
def test_postponement_with_result_signals_requires_review(payload, has_score, has_winner):
    contest = payload["contests"][0]
    contest["status"] = "postponed"
    if not has_score:
        contest["score"] = None
    if not has_winner:
        contest["winner"] = None
    with pytest.raises(ValidationError, match="postponed game must not have a score or winner"):
        Game.model_validate(contest)


@pytest.mark.parametrize("key", ["A1", "B4", "A_extra", "B_extra"])
def test_period_fields_are_required(payload: dict, key: str) -> None:
    del payload["contests"][0]["score"][key]
    with pytest.raises(ValidationError) as exc:
        LeagueSchedule.model_validate(payload)
    assert exc.value.errors()[0]["loc"] == ("contests", 0, "score", key)
    assert exc.value.errors()[0]["type"] == "missing"


@pytest.mark.parametrize("value", [None, -1, True, 1.5, "16"])
def test_regulation_points_require_nonnegative_json_integers(payload: dict, value: object) -> None:
    payload["contests"][0]["score"]["A1"] = value
    with pytest.raises(ValidationError) as exc:
        LeagueSchedule.model_validate(payload)
    assert exc.value.errors()[0]["loc"] == ("contests", 0, "score", "A1")


@pytest.mark.parametrize("key", ["score", "winner"])
def test_missing_result_fields_are_not_treated_as_unplayed(payload: dict, key: str) -> None:
    del payload["contests"][0][key]
    with pytest.raises(ValidationError):
        LeagueSchedule.model_validate(payload)


@pytest.mark.parametrize("value", ["2026-10-31T13:00:00", 1793451600, "1793451600"])
def test_time_requires_timestamp_with_timezone(payload: dict, value: object) -> None:
    payload["contests"][0]["time"] = value
    with pytest.raises(ValidationError):
        LeagueSchedule.model_validate(payload)


@pytest.mark.parametrize("side", ["first_team", "second_team"])
def test_nested_team_id_must_match_reference(payload: dict, side: str) -> None:
    payload["contests"][0][side]["id"] = 99999
    with pytest.raises(ValidationError, match=f"{side}_id does not match"):
        LeagueSchedule.model_validate(payload)


def test_contest_requires_different_teams(payload: dict) -> None:
    contest = payload["contests"][0]
    contest["second_team"] = contest["first_team"]
    contest["second_team_id"] = contest["first_team_id"]
    with pytest.raises(ValidationError, match="two different teams"):
        LeagueSchedule.model_validate(payload)


@pytest.mark.parametrize("winner_id", [99999, 4851])
def test_winner_must_be_participating_team_with_higher_score(payload: dict, winner_id: int) -> None:
    payload["contests"][0]["winner"]["id"] = winner_id
    with pytest.raises(ValidationError, match="winner"):
        LeagueSchedule.model_validate(payload)


def test_overtime_is_included_in_winner_validation(payload: dict) -> None:
    contest = payload["contests"][0]
    contest["score"]["A_extra"] = 20
    contest["score"]["B_extra"] = 2
    contest["winner"] = contest["first_team"]
    score = LeagueSchedule.model_validate(payload).contests[0].score
    assert (score.first_team_total_pts, score.second_team_total_pts) == (81, 79)


def test_tied_score_cannot_have_a_winner(payload: dict) -> None:
    payload["contests"][0]["score"]["A_extra"] = 16
    with pytest.raises(ValidationError, match="winner does not match"):
        LeagueSchedule.model_validate(payload)


def test_forfeit_retains_source_result_without_assuming_scoring_rules(payload: dict) -> None:
    contest = payload["contests"][0]
    contest["is_forfeit"] = True
    contest["winner"] = contest["first_team"]
    assert LeagueSchedule.model_validate(payload).contests[0].is_forfeit is True


def test_duplicate_contest_ids_are_rejected(payload: dict) -> None:
    payload["contests"].append(payload["contests"][0])
    with pytest.raises(ValidationError, match="contest IDs must be unique"):
        LeagueSchedule.model_validate(payload)


def test_optional_metadata_and_unknown_status(payload: dict) -> None:
    del payload["league"]["genius_competition_id"]
    contest = payload["contests"][2]
    del contest["kss_live_id"]
    del contest["genius_match_id"]
    del contest["first_team"]["logo"]
    contest["status"] = "unrecognized-source-state"
    contest["unrelated_api_metadata"] = {"anything": True}
    schedule = LeagueSchedule.model_validate(payload)
    assert schedule.league.genius_competition_id is None
    assert schedule.contests[2].kss_live_id is None
    assert schedule.contests[2].first_team.logo is None
    assert schedule.contests[2].status is GameStatus.COMPLETED
