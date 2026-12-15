"""Exercise source requests and shared retry behavior without network access."""

import copy
import json
from dataclasses import asdict
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest
from bs4 import BeautifulSoup

from ingestion import http_client, workflows
from ingestion.fetcher.exceptions import IngestionWorkflowError
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule
from ingestion.models import GameBoxScore, GameStatus, PlayerSeasonStats
from ingestion.parsers.games_parser import parse_schedule
from ingestion.sources.dscore import DScoreClient
from ingestion.sources.kss_live import KSSClient
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats


@pytest.fixture
def mock_http(monkeypatch):
    client_class = httpx.Client

    def install(handler):
        monkeypatch.setattr(
            http_client.httpx,
            "Client",
            lambda **kwargs: client_class(
                transport=httpx.MockTransport(handler), **kwargs
            ),
        )

    return install


def test_kss_league_request_fetches_expanded_html(mock_http):
    html = "<html>Statistika igrača</html>"

    def handler(request):
        assert request.method == "POST"
        assert str(request.url) == "https://kss-live.com/s2627/kls/statistika_igraci.php"
        assert request.headers["Content-Type"] == "application/x-www-form-urlencoded"
        assert parse_qs(request.content.decode(), keep_blank_values=True) == {
            "ord": ["..."], "kolo_min": [""], "kolo_max": [""],
            "max_broj": ["999"], "Submit": ["Izračunaj"], "id": ["1"],
        }
        return httpx.Response(200, text=html)

    mock_http(handler)
    assert KSSClient().get_league_player_stats() == html


def test_fetch_player_season_stats_uses_discovery_and_individual_summaries(mock_http):
    fixtures = Path(__file__).parent / "fixtures"
    leaderboard = BeautifulSoup((fixtures / "kss_leaderboard.html").read_text(encoding="utf-8"), "html.parser")
    for row in leaderboard.select("table.table-stats tbody tr"):
        player_id = int(parse_qs(row.find("a")["href"].split("?", 1)[1])["igrac"][0])
        if player_id not in (15, 105):
            row.decompose()
        else:
            # Discovery must not take statistics from this page.
            for cell in row.find_all("td")[1:]:
                cell.string = "unavailable"
    # A repeated discovery row must not cause another player request or record.
    leaderboard.select_one("table.table-stats tbody").append(
        copy.deepcopy(leaderboard.select_one("table.table-stats tbody tr"))
    )

    player_html = (fixtures / "kss_player_15.html").read_text(encoding="utf-8")
    # Model a listed player with no appearances using a modified test response.
    zero_player = BeautifulSoup(player_html, "html.parser")
    zero_player.select_one(".team-meta__name").string = "Krsmanovic Kosta (TEAM)"
    zero_player.select_one("table.table-stats tbody").clear()
    zero_player.select_one("tfoot tr td").string = "Ukupno: (0 ut.)"
    for row in zero_player.select("tfoot tr"):
        for cell in row.find_all("td")[1:]:
            cell.string = "/".join("0" for _ in cell.get_text().split("/"))
    requested_ids = []
    leaderboard_requests = []

    def handler(request):
        if request.method == "POST":
            assert request.url.path == "/s2627/kls/statistika_igraci.php"
            leaderboard_requests.append(request)
            return httpx.Response(200, text=str(leaderboard))
        assert request.method == "GET"
        assert request.url.path == "/s2627/kls/igrac_stat.php"
        player_id = int(request.url.params["igrac"])
        requested_ids.append(player_id)
        assert player_id in (15, 105)
        return httpx.Response(200, text=player_html if player_id == 15 else str(zero_player))

    mock_http(handler)
    result = fetch_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "success"
    assert result.failures == []
    snapshots = result.records

    assert len(leaderboard_requests) == 1
    assert requested_ids == [15, 105]
    assert all(isinstance(snapshot, PlayerSeasonStats) for snapshot in snapshots)
    assert [(snapshot.player_id, snapshot.league_id, snapshot.season) for snapshot in snapshots] == [
        (15, 290, "2026-27"), (105, 290, "2026-27"),
    ]
    assert snapshots[0].totals.points == 108
    assert snapshots[0].averages.points == 18
    assert snapshots[0].player_name == "Avdalovic Marko"
    assert snapshots[0].team_name == "MEGA SUPER"
    assert [game.kss_live_id for game in snapshots[0].games] == [2, 12, 13, 24, 26, 35]
    assert snapshots[0].totals.total_rebounds == 69
    assert snapshots[1].player_name == "Krsmanovic Kosta"
    assert snapshots[1].games_played == snapshots[1].totals.points == 0
    assert snapshots[1].games == []


def test_fetch_player_season_stats_succeeds_for_empty_leaderboard(mock_http):
    requests = []

    def handler(request):
        requests.append(request)
        assert request.method == "POST"
        return httpx.Response(200, text="<table class='table-stats'><tbody></tbody></table>")

    mock_http(handler)

    result = fetch_player_season_stats(league_id=290, season="2026-27")
    assert result.records == result.failures == []
    assert result.status == "success"
    assert len(requests) == 1


@pytest.mark.parametrize("player_ids", [[], [15], [105, 15, 105]])
def test_fetch_known_players_skips_leaderboard(mock_http, player_ids):
    html = (Path(__file__).parent / "fixtures" / "kss_player_15.html").read_text(encoding="utf-8")
    requested = []

    def handler(request):
        assert request.method == "GET"
        assert request.url.path == "/s2627/kls/igrac_stat.php"
        requested.append(int(request.url.params["igrac"]))
        return httpx.Response(200, text=html)

    mock_http(handler)
    result = fetch_player_season_stats(
        league_id=290, season="2026-27", player_ids=player_ids,
    )
    assert result.status == "success"
    assert result.failures == []
    assert requested == list(dict.fromkeys(player_ids))
    assert [player.player_id for player in result.records] == requested
    assert all(player.totals.points == 108 and len(player.games) == 6 for player in result.records)


@pytest.mark.parametrize("failure", ["http", "html", "stats"])
def test_fetch_known_players_reports_failures_and_continues(mock_http, failure):
    html = (Path(__file__).parent / "fixtures" / "kss_player_15.html").read_text(encoding="utf-8")
    requested = []

    def handler(request):
        assert request.method == "GET"
        assert request.url.path == "/s2627/kls/igrac_stat.php"
        player_id = int(request.url.params["igrac"])
        requested.append(player_id)
        if player_id == 105:
            if failure == "http":
                return httpx.Response(404)
            if failure == "html":
                return httpx.Response(200, text="Unavailable")
            return httpx.Response(200, text=html.replace("<td>108</td>", "<td>109</td>"))
        return httpx.Response(200, text=html)

    mock_http(handler)
    result = fetch_player_season_stats(
        league_id=290, season="2026-27", player_ids=[15, 105, 109],
    )
    assert requested == [15, 105, 109]
    assert result.status == "partial"
    assert [player.player_id for player in result.records] == [15, 109]
    assert [error.record_id for error in result.failures] == [105]
    assert result.failures[0].error_type == {
        "http": "HTTPStatusError", "html": "ValueError", "stats": "ValidationError",
    }[failure]


def test_refresh_empty_player_ids_makes_no_requests_or_connections(mock_http, monkeypatch):
    def unexpected_call(*args, **kwargs):
        pytest.fail("An empty player list must not make requests or database connections")

    mock_http(unexpected_call)
    monkeypatch.setattr(workflows, "connect", unexpected_call)
    result = workflows.refresh_player_season_stats(
        league_id=290, season="2026-27", player_ids=[],
    )
    assert result.status == "success"
    assert result.records == result.failures == []


@pytest.mark.parametrize("stage, failure, error, message", [
    ("leaderboard", "http", httpx.HTTPStatusError, "404"),
    ("leaderboard", "html", ValueError, "leaderboard table or tbody is missing"),
    ("player", "http", httpx.HTTPStatusError, "404"),
    ("player", "html", ValueError, "heading, table body or footer is missing"),
    ("player", "stats", ValueError, "points must match made shots"),
])
def test_fetch_player_season_stats_distinguishes_workflow_and_record_failures(
    mock_http, stage, failure, error, message
):
    player_html = (Path(__file__).parent / "fixtures" / "kss_player_15.html").read_text(encoding="utf-8")
    leaderboard = """<table class='table-stats'><tbody>
        <tr><td><a href='igrac_stat.php?igrac=15'>Player A</a></td></tr>
        <tr><td><a href='igrac_stat.php?igrac=105'>Player B</a></td></tr>
        <tr><td><a href='igrac_stat.php?igrac=109'>Player C</a></td></tr>
    </tbody></table>"""
    requested = []

    def handler(request):
        is_leaderboard = request.method == "POST"
        player_id = None if is_leaderboard else int(request.url.params["igrac"])
        requested.append("leaderboard" if is_leaderboard else player_id)
        if (stage == "leaderboard" and is_leaderboard) or (stage == "player" and player_id == 105):
            if failure == "http":
                return httpx.Response(404)
            if failure == "stats":
                return httpx.Response(200, text=player_html.replace("<td>108</td>", "<td>109</td>"))
            return httpx.Response(200, text="<html>Unavailable</html>")
        return httpx.Response(200, text=leaderboard if is_leaderboard else player_html)

    mock_http(handler)

    if stage == "leaderboard":
        with pytest.raises(IngestionWorkflowError, match="KSS player discovery failed") as exc:
            fetch_player_season_stats(league_id=290, season="2026-27")
        assert isinstance(exc.value.__cause__, error)
        assert message in str(exc.value.__cause__)
        assert requested == ["leaderboard"]
    else:
        result = fetch_player_season_stats(league_id=290, season="2026-27")
        assert result.status == "partial"
        assert [record.player_id for record in result.records] == [15, 109]
        assert len(result.failures) == 1
        assert result.failures[0].record_id == 105
        assert result.failures[0].error_type == ("ValidationError" if failure == "stats" else error.__name__)
        assert message in result.failures[0].message
        assert requested == ["leaderboard", 15, 105, 109]


def test_kss_individual_request_needs_only_player_id(mock_http):
    html = "<html>Ukupno: (6 ut.)</html>"

    def handler(request):
        assert request.method == "GET"
        assert str(request.url) == "https://kss-live.com/s2627/kls/igrac_stat.php?igrac=15"
        return httpx.Response(200, text=html)

    mock_http(handler)
    assert KSSClient().get_player_stats(15) == html


def test_all_player_records_fail_without_reporting_success(mock_http):
    requested = []
    leaderboard = """<table class='table-stats'><tbody>
        <tr><td><a href='igrac_stat.php?igrac=15'>Player A</a></td></tr>
        <tr><td><a href='igrac_stat.php?igrac=105'>Player B</a></td></tr>
    </tbody></table>"""

    def handler(request):
        if request.method == "POST":
            return httpx.Response(200, text=leaderboard)
        requested.append(int(request.url.params["igrac"]))
        return httpx.Response(404)

    mock_http(handler)
    result = fetch_player_season_stats(league_id=290, season="2026-27")

    assert result.status == "failed"
    assert result.records == []
    assert [failure.record_id for failure in result.failures] == requested == [15, 105]
    assert all(failure.error_type == "HTTPStatusError" and "404" in failure.message for failure in result.failures)


def test_player_ingestion_reports_bad_discovery_rows_and_continues(mock_http):
    html = (Path(__file__).parent / "fixtures" / "kss_player_15.html").read_text(encoding="utf-8")
    leaderboard = """<table class='table-stats'><tbody>
        <tr><td><a href='?igrac=15'>Player A</a></td></tr>
        <tr><td>Missing link</td></tr>
        <tr><td><a href='?igrac=105'> </a></td></tr>
        <tr><td><a href='?igrac=109'>Player B</a></td></tr>
        <tr><td><a href='?igrac=110'>Player C</a></td></tr>
    </tbody></table>"""
    requested = []

    def handler(request):
        if request.method == "POST":
            return httpx.Response(200, text=leaderboard)
        player_id = int(request.url.params["igrac"])
        requested.append(player_id)
        return httpx.Response(404) if player_id == 109 else httpx.Response(200, text=html)

    mock_http(handler)
    result = fetch_player_season_stats(league_id=290, season="2026-27")

    assert result.status == "partial"
    assert [player.player_id for player in result.records] == [15, 110]
    assert requested == [15, 109, 110]
    assert [(failure.record_id, failure.row_number) for failure in result.failures] == [
        (None, 2), (105, 3), (109, None),
    ]
    assert [failure.error_type for failure in result.failures] == [
        "ValueError", "ValueError", "HTTPStatusError",
    ]
    assert all(failure.message for failure in result.failures)


def test_all_leaderboard_rows_fail_without_requesting_player_pages(mock_http):
    def handler(request):
        assert request.method == "POST"
        return httpx.Response(200, text="""<table class='table-stats'><tbody>
            <tr><td>Missing link</td></tr>
            <tr><td><a href='?igrac=unknown'>Player</a></td></tr>
        </tbody></table>""")

    mock_http(handler)
    result = fetch_player_season_stats(league_id=290, season="2026-27")

    assert result.status == "failed"
    assert result.records == []
    assert [failure.record_id for failure in result.failures] == [None, None]
    assert [failure.row_number for failure in result.failures] == [1, 2]


def test_dscore_still_returns_decoded_json(mock_http):
    def handler(request):
        assert request.method == "GET"
        assert str(request.url) == "https://new-api.dscore.live/leagues/290/public-schedule"
        return httpx.Response(200, json={"contests": []})

    mock_http(handler)
    assert DScoreClient().get_schedule(290) == {"contests": []}


@pytest.fixture
def dscore_payloads():
    fixtures = Path(__file__).parent / "fixtures"
    schedule = json.loads((fixtures / "dscore_schedule.json").read_text(encoding="utf-8"))
    schedule["contests"] = [game for game in schedule["contests"] if game["id"] in (18328, 18361)]
    statistics = json.loads((fixtures / "dscore_statistics_18328.json").read_text(encoding="utf-8"))
    return schedule, statistics


def test_fetch_game_stats_uses_dscore_ids_and_preserves_schedule(mock_http, dscore_payloads):
    schedule_payload, statistics = dscore_payloads
    # A synthetic second completed game exercises batch ordering.
    second = copy.deepcopy(schedule_payload["contests"][0])
    second.update(id=99999, kss_live_id=999)
    schedule_payload["contests"].append(second)
    requested = []

    def handler(request):
        assert request.method == "GET"
        requested.append(request.url.path)
        if request.url.path == "/leagues/290/public-schedule":
            return httpx.Response(200, json=schedule_payload)
        contest_id = int(request.url.path.split("/")[2])
        assert request.url.path == f"/contests/{contest_id}/statistics"
        assert contest_id in (18328, 99999)
        return httpx.Response(200, json={**statistics, "id": contest_id})

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)
    result = fetch_game_stats(games=schedule.records)
    assert result.status == "success"
    assert result.failures == []
    box_scores = result.records

    assert requested == [
        "/leagues/290/public-schedule", "/contests/18328/statistics", "/contests/99999/statistics",
    ]
    assert schedule.league.id == 290
    assert [game.id for game in schedule.records] == [18328, 18361, 99999]
    assert schedule.records[0].kss_live_id == 5
    assert schedule.records[1].status == GameStatus.UNPLAYED
    assert all(isinstance(box_score, GameBoxScore) for box_score in box_scores)
    assert [box_score.contest_id for box_score in box_scores] == [18328, 99999]
    assert box_scores[0].status == "F"
    assert (box_scores[0].first_team.score, box_scores[0].second_team.score) == (61, 77)
    assert box_scores[0].first_team.totals.points == 61


@pytest.mark.parametrize("state", ["empty", "unplayed", "postponed", "unknown"])
def test_fetch_game_stats_does_not_request_unfinished_games(mock_http, dscore_payloads, state):
    schedule_payload, _ = dscore_payloads
    completed, unplayed = schedule_payload["contests"]
    schedule_payload["contests"] = [] if state == "empty" else [unplayed]
    if state == "unknown":
        unplayed["score"] = completed["score"]  # Score without a winner.
    elif state == "postponed":
        unplayed["status"] = "postponed"
    requested = []

    def handler(request):
        requested.append(request.url.path)
        assert request.url.path == "/leagues/290/public-schedule"
        return httpx.Response(200, json=schedule_payload)

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)
    box_scores = fetch_game_stats(games=schedule.records)

    assert requested == ["/leagues/290/public-schedule"]
    assert len(schedule.records) == (0 if state == "empty" else 1)
    assert box_scores.records == box_scores.failures == []
    assert box_scores.status == "success"


@pytest.mark.parametrize("failure, error, message", [
    ("schedule_http", httpx.HTTPStatusError, "404"),
    ("schedule_json", ValueError, "Expecting value"),
    ("schedule_league", KeyError, "name"),
    ("schedule_contests", TypeError, "contests must be a JSON array"),
    ("statistics_http", httpx.HTTPStatusError, "404"),
    ("statistics_timeout", httpx.ReadTimeout, "timed out"),
    ("statistics_json", ValueError, "Expecting value"),
    ("statistics_shape", TypeError, "boxscore must be a JSON object"),
    ("statistics_missing", KeyError, "boxscore"),
    ("statistics_math", ValueError, "points must match made shots"),
    ("statistics_provisional", ValueError, "box score is not final"),
    ("statistics_wrong_game", ValueError, "box-score contest ID does not match requested game"),
])
def test_fetch_game_stats_distinguishes_workflow_and_record_failures(
    mock_http, monkeypatch, dscore_payloads, failure, error, message
):
    schedule_payload, statistics = dscore_payloads
    # A failed box score must not prevent fetching the next completed game.
    second = copy.deepcopy(schedule_payload["contests"][0])
    second.update(id=99999, kss_live_id=999)
    schedule_payload["contests"].append(second)
    if failure == "schedule_league":
        del schedule_payload["league"]["name"]
    elif failure == "schedule_contests":
        schedule_payload["contests"] = None
    requested = []

    def handler(request):
        requested.append(request.url.path)
        is_schedule = request.url.path == "/leagues/290/public-schedule"
        is_failed_game = request.url.path == "/contests/18328/statistics"
        if (is_schedule and failure == "schedule_http") or (is_failed_game and failure == "statistics_http"):
            return httpx.Response(404)
        if is_failed_game and failure == "statistics_timeout":
            raise httpx.ReadTimeout("timed out", request=request)
        if is_schedule and failure == "schedule_json":
            return httpx.Response(200, text="<html>Unavailable</html>")
        if is_failed_game and failure == "statistics_json":
            return httpx.Response(200, text="not JSON")
        if is_failed_game and failure == "statistics_shape":
            return httpx.Response(200, json={"boxscore": []})
        if is_failed_game and failure == "statistics_missing":
            return httpx.Response(200, json={"id": 18328})
        if is_failed_game and failure == "statistics_math":
            invalid = copy.deepcopy(statistics)
            invalid["boxscore"]["d_ukupno"]["po"] = "999"
            return httpx.Response(200, json=invalid)
        if is_failed_game and failure == "statistics_provisional":
            invalid = copy.deepcopy(statistics)
            invalid["boxscore"]["status"] = "P"
            return httpx.Response(200, json=invalid)
        if is_failed_game and failure == "statistics_wrong_game":
            return httpx.Response(200, json={**statistics, "id": 99999})
        if is_schedule:
            return httpx.Response(200, json=schedule_payload)
        return httpx.Response(200, json={**statistics, "id": int(request.url.path.split("/")[2])})

    mock_http(handler)
    monkeypatch.setattr(http_client.time, "sleep", lambda _: None)

    if failure.startswith("schedule_"):
        with pytest.raises(IngestionWorkflowError, match="DScore schedule ingestion failed") as exc:
            fetch_schedule(league_id=290)
        assert isinstance(exc.value.__cause__, error)
        assert message in str(exc.value.__cause__)
        assert requested == ["/leagues/290/public-schedule"]
    else:
        schedule = parse_schedule(schedule_payload)
        original = asdict(schedule)
        result = fetch_game_stats(games=schedule.records)
        assert result.status == "partial"
        assert [record.contest_id for record in result.records] == [99999]
        assert len(result.failures) == 1
        assert result.failures[0].record_id == 18328
        expected_type = {"statistics_math": "ValidationError", "statistics_json": "JSONDecodeError"}.get(failure, error.__name__)
        assert result.failures[0].error_type == expected_type
        assert message in result.failures[0].message
        assert asdict(schedule) == original
        assert requested == ["/contests/18328/statistics"] * (3 if failure == "statistics_timeout" else 1) + [
            "/contests/99999/statistics",
        ]


def test_fetch_schedule_only_requests_schedule(mock_http, dscore_payloads):
    schedule_payload, _ = dscore_payloads
    requested = []

    def handler(request):
        requested.append(request.url.path)
        assert request.method == "GET"
        assert request.url.path == "/leagues/290/public-schedule"
        return httpx.Response(200, json=schedule_payload)

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)

    assert schedule.status == "success"
    assert schedule.failures == []
    assert requested == ["/leagues/290/public-schedule"]
    assert [game.id for game in schedule.records] == [18328, 18361]
    assert schedule.records[0].kss_live_id == 5


@pytest.mark.parametrize("all_invalid", [False, True])
def test_schedule_row_failures_allow_valid_games_to_reach_box_scores(
    mock_http, dscore_payloads, all_invalid
):
    schedule_payload, statistics = dscore_payloads
    first = schedule_payload["contests"][0]
    last = copy.deepcopy(first)
    last["id"] = 99999
    invalid = copy.deepcopy(first)
    invalid["id"] = 22222
    del invalid["time"]
    schedule_payload["contests"] = (
        [invalid, None] if all_invalid else [first, invalid, None, last, copy.deepcopy(first)]
    )
    requested = []

    def handler(request):
        requested.append(request.url.path)
        if request.url.path == "/leagues/290/public-schedule":
            return httpx.Response(200, json=schedule_payload)
        contest_id = int(request.url.path.split("/")[2])
        return httpx.Response(200, json={**statistics, "id": contest_id})

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)
    before = asdict(schedule)
    box_scores = fetch_game_stats(games=schedule.records)

    assert schedule.status == ("failed" if all_invalid else "partial")
    assert schedule.league.id == 290
    ids = [] if all_invalid else [18328, 99999]
    assert [game.id for game in schedule.records] == ids
    assert [box.contest_id for box in box_scores.records] == ids
    assert box_scores.status == "success"
    assert [(failure.record_id, failure.row_number) for failure in schedule.failures] == (
        [(22222, 1), (None, 2)] if all_invalid else [(22222, 2), (None, 3), (18328, 5)]
    )
    assert requested == ["/leagues/290/public-schedule"] + [
        f"/contests/{contest_id}/statistics" for contest_id in ids
    ]
    assert asdict(schedule) == before


def test_all_box_scores_fail_without_losing_schedule(mock_http, dscore_payloads):
    schedule_payload, _ = dscore_payloads
    second = copy.deepcopy(schedule_payload["contests"][0])
    second["id"] = 99999
    schedule_payload["contests"].append(second)
    requested = []

    def handler(request):
        if request.url.path == "/leagues/290/public-schedule":
            return httpx.Response(200, json=schedule_payload)
        requested.append(int(request.url.path.split("/")[2]))
        return httpx.Response(404)

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)
    original = asdict(schedule)
    result = fetch_game_stats(games=schedule.records)

    assert result.status == "failed"
    assert result.records == []
    assert [failure.record_id for failure in result.failures] == requested == [18328, 99999]
    assert all(failure.error_type == "HTTPStatusError" and "404" in failure.message for failure in result.failures)
    assert asdict(schedule) == original


@pytest.mark.parametrize("source", ["players", "box_scores"])
@pytest.mark.parametrize("stage", ["workflow", "record"])
def test_unexpected_errors_propagate(mock_http, dscore_payloads, source, stage):
    schedule_payload, _ = dscore_payloads

    def handler(request):
        if source == "players" and stage == "record" and request.method == "POST":
            return httpx.Response(200, text="""<table class='table-stats'><tbody>
                <tr><td><a href='igrac_stat.php?igrac=15'>Player</a></td></tr>
            </tbody></table>""")
        raise RuntimeError("unexpected bug")

    mock_http(handler)
    with pytest.raises(RuntimeError, match="^unexpected bug$") as exc:
        if source == "players":
            fetch_player_season_stats(league_id=290, season="2026-27")
        elif stage == "workflow":
            fetch_schedule(league_id=290)
        else:
            fetch_game_stats(games=parse_schedule(schedule_payload).records)
    assert not isinstance(exc.value, IngestionWorkflowError)


def test_fetch_game_stats_only_requests_completed_supplied_games(mock_http, dscore_payloads):
    schedule_payload, statistics = dscore_payloads
    schedule = parse_schedule(schedule_payload)
    completed, unplayed = schedule.records
    second = completed.model_copy(update={"id": 99999, "kss_live_id": 999})
    requested = []

    def handler(request):
        assert request.method == "GET"
        requested.append(request.url.path)
        contest_id = int(request.url.path.split("/")[2])
        assert request.url.path == f"/contests/{contest_id}/statistics"
        return httpx.Response(200, json={**statistics, "id": contest_id})

    mock_http(handler)
    result = fetch_game_stats(games=[second, unplayed, completed])
    assert result.status == "success"
    box_scores = result.records

    assert requested == ["/contests/99999/statistics", "/contests/18328/statistics"]
    assert [box_score.contest_id for box_score in box_scores] == [99999, 18328]


def test_fetch_game_stats_empty_games_makes_no_requests(mock_http):
    def handler(request):
        pytest.fail(f"unexpected request: {request.url}")

    mock_http(handler)
    result = fetch_game_stats(games=[])
    assert result.records == result.failures == []
    assert result.status == "success"


def test_shared_request_retries_post_with_same_form(mock_http, monkeypatch):
    requests = []
    sleeps = []

    def handler(request):
        requests.append(request)
        return httpx.Response(503 if len(requests) < 3 else 200, text="stats")

    mock_http(handler)
    monkeypatch.setattr(http_client.time, "sleep", sleeps.append)

    assert http_client.request("POST", "https://example.com/stats", data={"id": "1"}).text == "stats"
    assert len(requests) == 3
    assert all(request.content == requests[0].content for request in requests)
    assert sleeps == [1, 2]


@pytest.mark.parametrize("status, attempts", [(404, 1), (429, 1), (503, 3)])
def test_shared_request_propagates_http_errors(mock_http, monkeypatch, status, attempts):
    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(status)

    mock_http(handler)
    monkeypatch.setattr(http_client.time, "sleep", lambda _: None)

    with pytest.raises(httpx.HTTPStatusError):
        KSSClient().get_player_stats(15)
    assert len(requests) == attempts


def test_get_json_does_not_retry_invalid_json(mock_http):
    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, text="<html>not JSON</html>")

    mock_http(handler)
    with pytest.raises(ValueError):
        http_client.get_json("https://example.com/stats")
    assert len(requests) == 1


def test_pacing_spaces_attempts_across_sources_and_retries(mock_http, monkeypatch):
    elapsed = [0.0]
    starts = []

    def sleep(seconds):
        elapsed[0] += seconds

    def handler(request):
        starts.append(elapsed[0])
        if len(starts) == 1:
            return httpx.Response(503)
        return httpx.Response(200, json={"ok": True})

    mock_http(handler)
    monkeypatch.setattr(http_client.time, "monotonic", lambda: elapsed[0])
    monkeypatch.setattr(http_client.time, "sleep", sleep)
    with http_client.paced_requests(1.5):
        assert DScoreClient().get_schedule(290) == {"ok": True}
        KSSClient().get_league_player_stats()
        KSSClient().get_player_stats(15)
    assert starts == [0, 1.5, 3, 4.5]
    # Normal callers retain their original unpaced behavior.
    KSSClient().get_player_stats(15)
    assert starts[-1] == 4.5


def test_pacing_is_restored_after_exception(mock_http):
    mock_http(lambda request: httpx.Response(403))
    with pytest.raises(httpx.HTTPStatusError):
        with http_client.paced_requests(1.5):
            KSSClient().get_player_stats(15)
    assert http_client._request_interval == 0
    assert http_client._last_request_start is None


@pytest.mark.parametrize("interval", [0, -1, float("nan"), float("inf")])
def test_pacing_rejects_invalid_intervals(interval):
    with pytest.raises(ValueError):
        with http_client.paced_requests(interval):
            pytest.fail("Invalid pacing interval was accepted")
