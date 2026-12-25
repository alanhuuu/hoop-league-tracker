"""Tests for source data parsers."""

import copy
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from bs4 import BeautifulSoup
from pydantic import ValidationError

from ingestion.fetcher.results import ScheduleResult
from ingestion.models import BoxScore, Game, GameStatus, League, Score, Team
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
    path = Path(__file__).parent / "fixtures" / "kss_player_15.html"
    return path.read_text(encoding="utf-8")


@pytest.fixture
def kss_leaderboard_html() -> str:
    path = Path(__file__).parent / "fixtures" / "kss_leaderboard.html"
    return path.read_text(encoding="utf-8")


def test_parse_league_players_includes_zero_stat_players(kss_leaderboard_html: str) -> None:
    result = players_parser.parse_league_players(kss_leaderboard_html)
    assert result.status == "success"
    assert result.failures == []
    players = dict(result.records)

    assert len(players) == 173
    assert list(players.items())[:2] == [(15, "Avdalovic Marko"), (36, "Ustic Jovan")]
    assert players[105] == "Krsmanovic Kosta"
    assert players[109] == "Pesic Nikola"


def test_parse_league_players_ignores_stats_and_handles_nested_names(kss_leaderboard_html: str) -> None:
    soup = BeautifulSoup(kss_leaderboard_html, "html.parser")
    for row in soup.select("table.table-stats tbody tr"):
        for cell in row.find_all("td", recursive=False)[1:]:
            cell.decompose()
    html = str(soup).replace("Avdalovic Marko", "<span>Željko</span> &amp; Marko")

    result = players_parser.parse_league_players(html)
    assert result.status == "success"
    players = dict(result.records)

    assert len(players) == 173
    assert players[15] == "Željko & Marko"


@pytest.mark.parametrize("html", ["", "<html>Access denied</html>", "<table class='table-stats'></table>"])
def test_parse_league_players_requires_table_body(html: str) -> None:
    with pytest.raises(ValueError, match="table or tbody is missing"):
        players_parser.parse_league_players(html)


@pytest.mark.parametrize("link, record_id", [
    ("", None),
    ("<a>Player</a>", None),
    ("<a href='igrac_stat.php'>Player</a>", None),
    ("<a href='igrac_stat.php?igrac=1&igrac=2'>Player</a>", None),
    ("<a href='igrac_stat.php?igrac=0'>Player</a>", None),
    ("<a href='igrac_stat.php?igrac=unknown'>Player</a>", None),
    ("<a href='igrac_stat.php?igrac=1'> </a>", 1),
])
def test_parse_league_players_records_invalid_identity(link: str, record_id: int | None) -> None:
    html = f"<table class='table-stats'><tbody><tr><td>{link}</td></tr></tbody></table>"
    result = players_parser.parse_league_players(html)
    assert result.status == "failed"
    assert result.records == []
    assert len(result.failures) == 1
    assert result.failures[0].record_id == record_id
    assert result.failures[0].row_number == 1
    assert result.failures[0].error_type == "ValueError"
    assert result.failures[0].message


def test_parse_league_players_deduplicates_ids_and_keeps_first_name(kss_leaderboard_html: str) -> None:
    expected = dict(players_parser.parse_league_players(kss_leaderboard_html).records)
    del expected[36]

    result = players_parser.parse_league_players(
        kss_leaderboard_html.replace("igrac=36&", "igrac=15&")
    )
    assert result.status == "success"
    players = dict(result.records)

    assert players == expected
    assert list(players)[0] == 15
    assert players[15] == "Avdalovic Marko"


def test_parse_league_players_allows_empty_table() -> None:
    result = players_parser.parse_league_players("<table class='table-stats'><tbody></tbody></table>")
    assert result.records == result.failures == []
    assert result.status == "success"


def test_parse_player_stats_maps_published_totals_and_averages(kss_html: str) -> None:
    snapshot = players_parser.parse_player_stats(
        kss_html, 15, league_id=290, season="2026-27"
    )

    assert snapshot.player_id == 15
    assert snapshot.player_name == "Avdalovic Marko"
    assert (snapshot.league_id, snapshot.season, snapshot.team_name) == (
        290, "2026-27", "MEGA SUPER"
    )
    assert snapshot.games_played == 6
    assert "games" not in snapshot.model_dump()
    assert snapshot.totals.model_dump() == {
        "minutes": 174, "points": 108, "efficiency_index": 167,
        "free_throws_made": 18, "free_throws_attempted": 29, "free_throw_percentage": 62,
        "two_pointers_made": 42, "two_pointers_attempted": 57, "two_point_percentage": 74,
        "three_pointers_made": 2, "three_pointers_attempted": 10, "three_point_percentage": 20,
        "field_goals_made": 44, "field_goals_attempted": 67, "field_goal_percentage": 66,
        "offensive_rebounds": 28, "defensive_rebounds": 41, "total_rebounds": 69,
        "steals": 8, "turnovers": 16, "assists": 21,
        "blocks": 2, "blocks_received": 1, "fouls_committed": 12, "fouls_drawn": 22,
    }
    assert snapshot.averages.model_dump() == {
        "minutes": 29, "points": 18, "efficiency_index": 27.8,
        "free_throws_made": 3, "free_throws_attempted": 4.8, "free_throw_percentage": 62,
        "two_pointers_made": 7, "two_pointers_attempted": 9.5, "two_point_percentage": 74,
        "three_pointers_made": 0.3, "three_pointers_attempted": 1.7, "three_point_percentage": 20,
        "field_goals_made": 7.3, "field_goals_attempted": 11.2, "field_goal_percentage": 66,
        "offensive_rebounds": 4.7, "defensive_rebounds": 6.8, "total_rebounds": 11.5,
        "steals": 1.3, "turnovers": 2.7, "assists": 3.5,
        "blocks": 0.3, "blocks_received": 0.2, "fouls_committed": 2, "fouls_drawn": 3.7,
    }


def test_parse_player_stats_preserves_published_summary_when_history_differs(kss_html: str) -> None:
    soup = BeautifulSoup(kss_html, "html.parser")
    soup.select_one("tbody tr").decompose()
    snapshot = players_parser.parse_player_stats(
        str(soup), 15, league_id=290, season="2026-27"
    )

    assert snapshot.games_played == 6
    assert snapshot.totals.points == 108
    assert snapshot.averages.efficiency_index == 27.8


def test_parse_player_stats_handles_entities_and_nested_names(kss_html: str) -> None:
    html = kss_html.replace("Avdalovic Marko", "<span>Željko</span> &amp; Marko")
    snapshot = players_parser.parse_player_stats(html, 15, league_id=290, season="2026-27")
    assert snapshot.player_name == "Željko & Marko"


@pytest.mark.parametrize("html", ["", "<html>Access denied</html>", "<table class='table-stats'></table>"])
def test_parse_player_stats_requires_complete_structure(html: str) -> None:
    with pytest.raises(ValueError, match="heading, table or footer is missing"):
        players_parser.parse_player_stats(html, 15, league_id=290, season="2026-27")


@pytest.mark.parametrize(
    ("original", "replacement"),
    [
        ("Ukupno: (6 ut.)", "Ukupno:"),
        ("Prosek:", "Missing:"),
    ],
)
def test_parse_player_stats_rejects_incomplete_rows(
    kss_html: str, original: str, replacement: str
) -> None:
    with pytest.raises(ValueError):
        players_parser.parse_player_stats(
            kss_html.replace(original, replacement), 15, league_id=290, season="2026-27"
        )


def test_parse_player_stats_rejects_invalid_shooting(kss_html: str) -> None:
    with pytest.raises(ValidationError, match="points must match made shots"):
        players_parser.parse_player_stats(
            kss_html.replace("<td>108</td>", "<td>109</td>"),
            15, league_id=290, season="2026-27",
        )


def test_parse_player_stats_handles_no_appearances(kss_html: str) -> None:
    soup = BeautifulSoup(kss_html, "html.parser")
    soup.select_one("tbody").clear()
    soup.select_one("tfoot tr td").string = "Ukupno: (0 ut.)"
    for row in soup.select("tfoot tr"):
        for cell in row.find_all("td")[1:]:
            cell.string = "/".join("0" for _ in cell.get_text().split("/"))
    snapshot = players_parser.parse_player_stats(
        str(soup), 2, league_id=290, season="2026-27"
    )

    assert snapshot.games_played == 0
    assert snapshot.totals.points == snapshot.averages.total_rebounds == 0


def test_parse_box_score_translates_teams_and_totals(statistics_json: bytes) -> None:
    box_score = parse_box_score(statistics_json)

    assert box_score.contest_id == 18328
    assert box_score.status == "F"
    first, second = box_score.first_team, box_score.second_team
    assert (first.id, second.id) == (5, 8)
    assert (first.score, second.score) == (61, 77)
    assert (first.second_quarter_points, second.second_quarter_points) == (13, 26)
    assert first.overtime_points is None
    assert isinstance(first.totals, BoxScore)
    assert (first.totals.points, second.totals.points) == (61, 77)
    assert (first.totals.offensive_rebounds, first.totals.defensive_rebounds) == (16, 27)
    assert first.totals.free_throw_percentage == 71
    assert first.totals.fouls_drawn == 21
    assert "player_id" not in first.totals.model_dump()
    for team in (first, second):
        assert len(team.players) == 12
        assert len(team.model_dump(by_alias=True)["igraci"]) == 12


@pytest.mark.parametrize(
    ("key", "value"),
    [("min", True), ("po", None), ("1p%", "101%"), ("1pu", "3")],
)
def test_parse_box_score_rejects_invalid_team_totals(
    statistics_json: bytes, key: str, value: object
) -> None:
    payload = json.loads(statistics_json)
    payload["boxscore"]["d_ukupno"][key] = value

    with pytest.raises(ValidationError):
        parse_box_score(payload)


@pytest.mark.parametrize("player_rows", [None, "invalid", [{"po": "invalid"}], []])
def test_parse_box_score_rejects_incomplete_player_rosters(statistics_json, player_rows):
    payload = json.loads(statistics_json)
    payload["boxscore"]["d_igraci"] = player_rows
    with pytest.raises(ValidationError):
        parse_box_score(payload)


def test_parse_box_score_rejects_duplicate_players_across_teams(statistics_json):
    payload = json.loads(statistics_json)
    payload["boxscore"]["g_igraci"][0]["igrac_id"] = payload["boxscore"]["d_igraci"][0]["igrac_id"]
    with pytest.raises(ValidationError, match="player IDs must be unique"):
        parse_box_score(payload)


@pytest.mark.parametrize("incomplete", ["player", "score"])
def test_parse_box_score_rejects_nonempty_incomplete_rosters(statistics_json, incomplete):
    payload = json.loads(statistics_json)
    if incomplete == "player":
        payload["boxscore"]["d_igraci"].pop(0)  # Removes a two-point performance.
    else:
        payload["boxscore"]["d_rez"] += 1
    with pytest.raises(ValidationError, match="player points and team totals"):
        parse_box_score(payload)


def test_parse_box_score_preserves_every_player_stat_and_identity(statistics_json):
    from ingestion.normalization.translations import BOX_SCORE_ROW_ALIASES
    raw = json.loads(statistics_json)["boxscore"]
    parsed = parse_box_score(statistics_json)
    for side, team in (("d", parsed.first_team), ("g", parsed.second_team)):
        for source, player in zip(raw[f"{side}_igraci"], team.players, strict=True):
            assert player.player_id == int(source["igrac_id"])
            assert player.player_name == source["igrac_ime"]
            for field, alias in BOX_SCORE_ROW_ALIASES.items():
                assert getattr(player, field) == int(source[alias].removesuffix("%"))
            assert player.total_rebounds == int(source["skn"]) + int(source["sko"])


def test_kss_summary_ignores_absent_or_malformed_game_history(kss_html):
    soup = BeautifulSoup(kss_html, "html.parser")
    expected = players_parser.parse_player_stats(kss_html, 15, league_id=290, season="2026-27")
    soup.select_one("tbody").decompose()
    assert players_parser.parse_player_stats(str(soup), 15, league_id=290, season="2026-27") == expected


def test_parse_box_score_rejects_duplicate_teams(statistics_json: bytes) -> None:
    payload = json.loads(statistics_json)
    payload["boxscore"]["g_id"] = payload["boxscore"]["d_id"]

    with pytest.raises(ValidationError, match="two different teams"):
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

    assert isinstance(schedule, ScheduleResult)
    assert schedule.status == "success"
    assert schedule.failures == []
    assert isinstance(schedule.league, League)
    assert schedule.league.model_dump() == {
        "id": 290,
        "name": "TRIGLAV KLS",
        "type": 0,
        "kss_live_slug": "kls",
        "genius_competition_id": None,
    }
    assert len(schedule.records) == 132
    assert [contest.id for contest in schedule.records] == [
        contest["id"] for contest in json.loads(schedule_json)["contests"]
    ]
    contest = schedule.records[0]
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
    score = next(contest for contest in schedule.records if contest.id == 18333).score
    assert score.first_team_overtime is None
    assert score.second_team_overtime is None
    assert (score.first_team_total_pts, score.second_team_total_pts) == (86, 69)
    upcoming = next(contest for contest in schedule.records if contest.id == 18361)
    assert upcoming.score is None
    assert upcoming.winner is None
    assert upcoming.time == datetime(2026, 12, 12, tzinfo=timezone.utc)


def test_parse_schedule_classifies_full_fixture(schedule_json: str) -> None:
    schedule = games_parser.parse_schedule(schedule_json)

    assert sum(
        game.status is GameStatus.COMPLETED for game in schedule.records
    ) == 35
    assert sum(
        game.status is GameStatus.UNPLAYED for game in schedule.records
    ) == 97


def test_parse_schedule_preserves_three_observed_december_12_postponements():
    path = Path(__file__).parent / "fixtures/dscore_postponed_dec12.json"
    result = games_parser.parse_schedule(path.read_bytes())
    assert result.status == "success"
    assert {game.id for game in result.records} == {18360, 18362, 18364}
    for game in result.records:
        assert game.status is GameStatus.POSTPONED
        assert game.score is game.winner is None
        assert game.time.date().isoformat() == "2026-12-12"
        assert Game.model_validate(game.model_dump()).status is GameStatus.POSTPONED


def test_parse_schedule_reports_conflicting_postponement_and_continues(schedule_json):
    payload = json.loads(schedule_json)
    payload["contests"][0]["status"] = "postponed"
    result = games_parser.parse_schedule(payload)
    assert result.status == "partial"
    assert len(result.records) == len(payload["contests"]) - 1
    assert result.failures[0].record_id == payload["contests"][0]["id"]
    assert "postponed game must not have a score or winner" in result.failures[0].message


def test_parse_schedule_preserves_input(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    original = copy.deepcopy(payload)

    games_parser.parse_schedule(payload)

    assert payload == original


@pytest.mark.parametrize("as_json", [False, True])
def test_parse_schedule_keeps_valid_games_when_one_is_invalid(
    schedule_json: str, as_json: bool
) -> None:
    payload = json.loads(schedule_json)
    payload["contests"][1]["score"]["A1"] = -1

    result = games_parser.parse_schedule(json.dumps(payload) if as_json else payload)
    assert result.status == "partial"
    assert [game.id for game in result.records] == [
        game["id"] for index, game in enumerate(payload["contests"]) if index != 1
    ]
    assert len(result.failures) == 1
    assert result.failures[0].record_id == payload["contests"][1]["id"]
    assert result.failures[0].row_number == 2
    assert result.failures[0].error_type == "ValidationError"
    assert "A1" in result.failures[0].message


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
    assert schedule.records == []
    assert schedule.status == "success"
    assert schedule.failures == []


@pytest.mark.parametrize("entry", [None, [], "game", 1, {}, {"id": True}, {"id": "bad"}])
def test_parse_schedule_reports_malformed_entries(schedule_json: str, entry: object) -> None:
    payload = json.loads(schedule_json)
    first, last = payload["contests"][:2]
    payload["contests"] = [first, entry, last]

    result = games_parser.parse_schedule(payload)

    assert result.status == "partial"
    assert [game.id for game in result.records] == [first["id"], last["id"]]
    assert len(result.failures) == 1
    assert result.failures[0].record_id is None
    assert result.failures[0].row_number == 2
    assert result.failures[0].error_type in ("KeyError", "TypeError")


@pytest.mark.parametrize("league", [None, [], "league", {}, {"id": 0, "name": "League", "type": 0}])
def test_parse_schedule_rejects_unusable_league(schedule_json: str, league: object) -> None:
    payload = json.loads(schedule_json)
    payload["league"] = league

    with pytest.raises((TypeError, KeyError, ValidationError)):
        games_parser.parse_schedule(payload)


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

    result = games_parser.parse_schedule(payload)
    assert result.status == "partial"
    assert len(result.records) == len(payload["contests"]) - 1
    assert result.failures[0].error_type == "KeyError"
    assert result.failures[0].message == repr(key)
    assert result.failures[0].row_number == 1


@pytest.mark.parametrize("key", ["A1", "B4", "A_extra", "B_extra"])
def test_parse_schedule_requires_period_keys(schedule_json: str, key: str) -> None:
    payload = json.loads(schedule_json)
    del payload["contests"][0]["score"][key]

    result = games_parser.parse_schedule(payload)
    assert result.status == "partial"
    assert len(result.records) == len(payload["contests"]) - 1
    assert result.failures[0].error_type == "KeyError"
    assert result.failures[0].message == repr(key)
    assert result.failures[0].row_number == 1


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
    game = schedule.records[0]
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
    game = schedule.records[0]
    assert game.kss_live_id is None
    assert game.genius_match_id is None
    assert game.is_forfeit is None
    assert game.first_team.logo is None
    assert game.second_team.logo is None


def test_parse_schedule_still_checks_cross_field_consistency(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["contests"][0]["first_team_id"] = 999

    result = games_parser.parse_schedule(payload)
    assert result.status == "partial"
    assert len(result.records) == len(payload["contests"]) - 1
    assert "first_team_id does not match" in result.failures[0].message


def test_parse_schedule_still_rejects_duplicate_contests(schedule_json: str) -> None:
    payload = json.loads(schedule_json)
    payload["contests"].append(copy.deepcopy(payload["contests"][0]))

    result = games_parser.parse_schedule(payload)
    assert result.status == "partial"
    assert len(result.records) == len(payload["contests"]) - 1
    assert result.failures[0].record_id == payload["contests"][0]["id"]
    assert result.failures[0].row_number == len(payload["contests"])
    assert "contest IDs must be unique" in result.failures[0].message
