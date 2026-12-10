"""Tests for source data parsers."""

import copy
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from pydantic import ValidationError

from ingestion.models import BoxScore, Game, GameStatus, KSSLeaderboard, KSSPlayerTotalCountStats, League, LeagueSchedule, Score, Team
from ingestion.parsers import games_parser, players_parser, teams_parser
from ingestion.parsers.boxscore_parser import parse_box_score


@pytest.fixture
def schedule_json() -> str:
    path = Path(__file__).parent / "fixtures" / "dscore_schedule.json"
    return path.read_text(encoding="utf-8")


@pytest.fixture
def statistics_json() -> bytes:
    path = Path(__file__).parent / "fixtures" / "dscore_statistics_18328.json"
    return path.read_bytes()


@pytest.fixture
def kss_html() -> str:
    # Unmodified December 10, 2026 POST response with max_broj=999.
    path = Path(__file__).parent / "fixtures" / "kss_leaderboard.html"
    return path.read_text(encoding="utf-8")


def test_parse_kss_leaderboard_maps_all_total_count_stats(kss_html: str) -> None:
    leaderboard = players_parser.parse_kss_leaderboard(kss_html)

    assert isinstance(leaderboard, KSSLeaderboard)
    assert len(leaderboard.total_count_stats) == 173
    assert [total_count_stats.player_id for total_count_stats in leaderboard.total_count_stats[:2]] == [15, 36]
    total_count_stats = leaderboard.total_count_stats[0]
    assert isinstance(total_count_stats, KSSPlayerTotalCountStats)
    assert total_count_stats.model_dump() == {
        "player_id": 15,
        "player_name": "Avdalovic Marko",
        "minutes": 174,
        "points": 108,
        "efficiency_index": 167,
        "free_throws_made": 18,
        "free_throws_attempted": 29,
        "free_throw_percentage": 62.1,
        "two_pointers_made": 42,
        "two_pointers_attempted": 57,
        "two_point_percentage": 73.7,
        "three_pointers_made": 2,
        "three_pointers_attempted": 10,
        "three_point_percentage": 20,
        "field_goals_made": 44,
        "field_goals_attempted": 67,
        "field_goal_percentage": 65.7,
        "offensive_rebounds": 28,
        "defensive_rebounds": 41,
        "total_rebounds": 69,
        "steals": 8,
        "turnovers": 16,
        "assists": 21,
        "blocks": 2,
        "blocks_received": 1,
        "fouls_committed": 12,
        "fouls_drawn": 22,
    }


def test_parse_kss_leaderboard_handles_entities_and_nested_text(kss_html: str) -> None:
    html = kss_html.replace("Avdalovic Marko", "  <span>Željko</span> &amp; Marko  ")
    total_count_stats = players_parser.parse_kss_leaderboard(html).total_count_stats[0]
    assert total_count_stats.player_name == "Željko & Marko"


def test_parse_kss_leaderboard_preserves_zeros_and_negative_efficiency() -> None:
    cells = ["<a href='igrac_stat.php?igrac=2'>Player</a>", "-1"] + ["0"] * 15
    for index, value in {
        3: "0/0", 5: "0/0", 7: "0/0", 9: "0/0", 11: "0/0/0",
        12: "0/0", 14: "0/0", 15: "0/0",
    }.items():
        cells[index] = value
    row = "<tr>" + "".join(f"<td>{value}</td>" for value in cells) + "</tr>"
    html = f"<table class='table-stats'><tbody>{row}</tbody></table>"

    total_count_stats = players_parser.parse_kss_leaderboard(html).total_count_stats[0]
    assert total_count_stats.efficiency_index == -1
    assert total_count_stats.points == total_count_stats.minutes == total_count_stats.total_rebounds == 0
    assert total_count_stats.field_goal_percentage == 0


@pytest.mark.parametrize("html", ["", "<html>Access denied</html>", "<table class='table-stats'></table>"])
def test_parse_kss_leaderboard_requires_table_body(html: str) -> None:
    with pytest.raises(ValueError, match="table or tbody is missing"):
        players_parser.parse_kss_leaderboard(html)


@pytest.mark.parametrize(
    ("original", "replacement"),
    [
        ("<td>162</td>", ""),
        ("igrac=36", "missing=36"),
        ("19/27", "19/27/1"),
        ("70.4", "unknown"),
    ],
)
def test_parse_kss_leaderboard_rejects_entire_invalid_response(
    kss_html: str, original: str, replacement: str
) -> None:
    with pytest.raises(ValueError):
        players_parser.parse_kss_leaderboard(kss_html.replace(original, replacement))


def test_parse_kss_leaderboard_applies_model_validation(kss_html: str) -> None:
    with pytest.raises(ValidationError, match="points must match made shots"):
        players_parser.parse_kss_leaderboard(kss_html.replace("<td>108</td>", "<td>109</td>"))


def test_parse_kss_leaderboard_allows_empty_table() -> None:
    html = "<table class='table-stats'><tbody></tbody></table>"
    assert players_parser.parse_kss_leaderboard(html).total_count_stats == []


def test_parse_box_score_translates_players_and_team_totals(statistics_json: bytes) -> None:
    box_score = parse_box_score(statistics_json)

    assert box_score.contest_id == 18328
    assert box_score.status == "F"
    first, second = box_score.first_team, box_score.second_team
    assert (first.id, second.id) == (5, 8)
    assert (first.score, second.score) == (61, 77)
    assert (first.second_quarter_points, second.second_quarter_points) == (13, 26)
    assert first.overtime_points is None
    assert (len(first.players), len(second.players)) == (12, 12)
    assert isinstance(first.players[0], BoxScore)
    assert isinstance(first.totals, BoxScore)
    assert (first.totals.points, second.totals.points) == (61, 77)
    assert (first.totals.offensive_rebounds, first.totals.defensive_rebounds) == (16, 27)
    assert first.totals.free_throw_percentage == 71
    assert first.totals.fouls_drawn == 21
    assert "player_id" not in first.totals.model_dump()
    player = first.players[0]
    assert (player.player_id, player.jersey_number, player.efficiency_index) == (63, "9", -2)
    assert player.is_starter is False
    assert first.players[1].is_starter is True


@pytest.mark.parametrize(
    ("key", "value"),
    [("min", True), ("po", None), ("1p%", "101%"), ("1pu", "3")],
)
def test_parse_box_score_rejects_invalid_player_stats(
    statistics_json: bytes, key: str, value: object
) -> None:
    payload = json.loads(statistics_json)
    payload["boxscore"]["d_igraci"][0][key] = value

    with pytest.raises(ValidationError):
        parse_box_score(payload)


@pytest.mark.parametrize("value", ["yes", 1])
def test_parse_box_score_reports_invalid_starter(statistics_json: bytes, value: object) -> None:
    payload = json.loads(statistics_json)
    payload["boxscore"]["d_igraci"][0]["starter"] = value

    with pytest.raises(ValidationError, match="starter must be a boolean"):
        parse_box_score(payload)


def test_parser_modules_are_available() -> None:
    assert [module.__name__ for module in (players_parser, teams_parser, games_parser)] == [
        "ingestion.parsers.players_parser",
        "ingestion.parsers.teams_parser",
        "ingestion.parsers.games_parser",
    ]


@pytest.mark.parametrize("input_format", ["decoded", "text", "bytes", "bytearray"])
def test_parse_schedule_builds_nested_models(schedule_json: str, input_format: str) -> None:
    payload = {
        "decoded": json.loads(schedule_json),
        "text": schedule_json,
        "bytes": schedule_json.encode("utf-8"),
        "bytearray": bytearray(schedule_json, "utf-8"),
    }[input_format]

    schedule = games_parser.parse_schedule(payload)

    assert isinstance(schedule, LeagueSchedule)
    assert isinstance(schedule.league, League)
    assert schedule.league.model_dump() == {
        "id": 290,
        "name": "TRIGLAV KLS",
        "type": 0,
        "kss_live_slug": "kls",
        "genius_competition_id": None,
    }
    assert len(schedule.contests) == 132
    assert [contest.id for contest in schedule.contests] == [
        contest["id"] for contest in json.loads(schedule_json)["contests"]
    ]
    contest = schedule.contests[0]
    assert isinstance(contest, Game)
    assert isinstance(contest.first_team, Team)
    assert isinstance(contest.second_team, Team)
    assert isinstance(contest.winner, Team)
    assert isinstance(contest.score, Score)
    assert contest.round == 1
    assert contest.first_team.id == contest.first_team_id == 4851
    assert contest.first_team.name == "Borac"
    assert contest.second_team.name == "BKK Radnički"
    assert str(contest.first_team.logo) == (
        "https://api-playerbase.dscore.live/storage/club/12/logos/"
        "tGe0uM7rQ7WfII2PctlugVPj17I2QKjzgdBHvbhR.png"
    )
    assert str(contest.second_team.logo) == (
        "https://api-playerbase.dscore.live/storage/club/733/logos/"
        "RYye03bv9KEQMQmHRtFuYPwmcaZ7tCW8zpSjxfIm.png"
    )
    assert contest.winner.name == "BKK Radnički"
    assert contest.winner.logo is None
    assert contest.time == datetime(2026, 10, 31, 13, tzinfo=timezone.utc)
    assert contest.score.model_dump() == {
        "id": 6898,
        "first_team_q1": 16,
        "first_team_q2": 13,
        "first_team_q3": 17,
        "first_team_q4": 15,
        "second_team_q1": 13,
        "second_team_q2": 26,
        "second_team_q3": 17,
        "second_team_q4": 21,
        "first_team_overtime": 0,
        "second_team_overtime": 0,
    }
    assert contest.score.first_team_total_pts == 61
    assert contest.score.second_team_total_pts == 77
    assert contest.winner.id == contest.second_team_id == 4854
    assert contest.kss_live_id == 5
    assert contest.genius_match_id is None
    assert contest.is_forfeit is None
    assert contest.status is GameStatus.COMPLETED
    score = next(contest for contest in schedule.contests if contest.id == 18333).score
    assert score.first_team_overtime is None
    assert score.second_team_overtime is None
    assert (score.first_team_total_pts, score.second_team_total_pts) == (86, 69)
    upcoming = next(contest for contest in schedule.contests if contest.id == 18361)
    assert upcoming.score is None
    assert upcoming.winner is None
    assert upcoming.time == datetime(2026, 12, 12, tzinfo=timezone.utc)


def test_parse_schedule_classifies_full_fixture(schedule_json: str) -> None:
    schedule = games_parser.parse_schedule(schedule_json)

    assert sum(
        game.status is GameStatus.COMPLETED for game in schedule.contests
    ) == 35
    assert sum(
        game.status is GameStatus.UNPLAYED for game in schedule.contests
    ) == 97


def test_parse_schedule_preserves_input(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    original = copy.deepcopy(payload)

    games_parser.parse_schedule(payload)

    assert payload == original


@pytest.mark.parametrize("as_json", [False, True])
def test_parse_schedule_rejects_entire_invalid_schedule(
    schedule_json: str, as_json: bool
) -> None:
    payload = json.loads(schedule_json)
    payload["contests"][1]["score"]["A1"] = -1

    with pytest.raises(ValidationError) as exc:
        games_parser.parse_schedule(json.dumps(payload) if as_json else payload)

    assert exc.value.errors()[0]["loc"] == ("A1",)


@pytest.mark.parametrize("payload", ["{", b"{", bytearray(b"{")])
def test_parse_schedule_rejects_malformed_json(payload: object) -> None:
    with pytest.raises(json.JSONDecodeError):
        games_parser.parse_schedule(payload)


@pytest.mark.parametrize("payload", [None, [], "null", "[]"])
def test_parse_schedule_rejects_invalid_response_shapes(payload: object) -> None:
    with pytest.raises(TypeError):
        games_parser.parse_schedule(payload)


def test_parse_schedule_allows_empty_schedule(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["contests"] = []

    schedule = games_parser.parse_schedule(payload)

    assert schedule.league.id == 290
    assert schedule.contests == []


@pytest.mark.parametrize("key", ["league", "contests"])
def test_parse_schedule_requires_root_keys(schedule_json: str, key: str) -> None:
    payload = json.loads(schedule_json)
    del payload[key]

    with pytest.raises(KeyError) as exc:
        games_parser.parse_schedule(payload)

    assert exc.value.args == (key,)


@pytest.mark.parametrize("key", ["score", "winner", "first_team", "second_team"])
def test_parse_schedule_requires_nested_contest_keys(schedule_json: str, key: str) -> None:
    payload = json.loads(schedule_json)
    del payload["contests"][0][key]

    with pytest.raises(KeyError) as exc:
        games_parser.parse_schedule(payload)

    assert exc.value.args == (key,)


@pytest.mark.parametrize("key", ["A1", "B4", "A_extra", "B_extra"])
def test_parse_schedule_requires_period_keys(schedule_json: str, key: str) -> None:
    payload = json.loads(schedule_json)
    del payload["contests"][0]["score"][key]

    with pytest.raises(KeyError) as exc:
        games_parser.parse_schedule(payload)

    assert exc.value.args == (key,)


@pytest.mark.parametrize("contests", [{}, None, "", 0])
def test_parse_schedule_requires_contests_array(schedule_json: str, contests: object) -> None:
    payload = json.loads(schedule_json)
    payload["contests"] = contests

    with pytest.raises(TypeError, match="contests must be a JSON array"):
        games_parser.parse_schedule(payload)


def test_parse_schedule_preserves_optional_values_and_ignores_metadata(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["league"]["genius_competition_id"] = 123
    contest = payload["contests"][0]
    contest["genius_match_id"] = 456
    contest["is_forfeit"] = True
    contest["score"]["A_extra"] = 3
    contest["score"]["B_extra"] = 7
    contest["winner"]["logo"] = "https://example.com/winner.png"
    payload["extra_metadata"] = {"league": {"id": 999}}
    contest["extra_metadata"] = {"score": {"A1": 999}}

    schedule = games_parser.parse_schedule(payload)

    assert schedule.league.genius_competition_id == 123
    game = schedule.contests[0]
    assert game.genius_match_id == 456
    assert game.is_forfeit is True
    assert game.score.first_team_q1 == 16
    assert game.score.first_team_overtime == 3
    assert game.score.second_team_overtime == 7
    assert str(game.winner.logo) == "https://example.com/winner.png"


def test_parse_schedule_defaults_only_optional_fields(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    del payload["league"]["kss_live_slug"]
    del payload["league"]["genius_competition_id"]
    contest = payload["contests"][0]
    for key in ("kss_live_id", "genius_match_id", "is_forfeit"):
        del contest[key]
    del contest["first_team"]["logo"]
    del contest["second_team"]["logo"]

    schedule = games_parser.parse_schedule(payload)

    assert schedule.league.kss_live_slug is None
    assert schedule.league.genius_competition_id is None
    game = schedule.contests[0]
    assert game.kss_live_id is None
    assert game.genius_match_id is None
    assert game.is_forfeit is None
    assert game.first_team.logo is None
    assert game.second_team.logo is None


def test_parse_schedule_still_checks_cross_field_consistency(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["contests"][0]["first_team_id"] = 999

    with pytest.raises(ValidationError, match="first_team_id does not match"):
        games_parser.parse_schedule(payload)


def test_parse_schedule_still_rejects_duplicate_contests(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["contests"].append(copy.deepcopy(payload["contests"][0]))

    with pytest.raises(ValidationError, match="contest IDs must be unique"):
        games_parser.parse_schedule(payload)
