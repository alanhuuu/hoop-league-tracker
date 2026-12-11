"""Exercise source requests and shared retry behavior without network access."""

import copy
import json
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest
from bs4 import BeautifulSoup

from ingestion import http_client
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
    snapshots = fetch_player_season_stats(league_id=290, season="2026-27")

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


def test_fetch_player_season_stats_returns_empty_list_for_empty_leaderboard(mock_http):
    requests = []

    def handler(request):
        requests.append(request)
        assert request.method == "POST"
        return httpx.Response(200, text="<table class='table-stats'><tbody></tbody></table>")

    mock_http(handler)

    assert fetch_player_season_stats(league_id=290, season="2026-27") == []
    assert len(requests) == 1


@pytest.mark.parametrize("stage, failure, error, message", [
    ("leaderboard", "http", httpx.HTTPStatusError, "404"),
    ("leaderboard", "html", ValueError, "leaderboard table or tbody is missing"),
    ("player", "http", httpx.HTTPStatusError, "404"),
    ("player", "html", ValueError, "heading, table body or footer is missing"),
    ("player", "stats", ValueError, "points must match made shots"),
])
def test_fetch_player_season_stats_stops_on_failure(mock_http, stage, failure, error, message):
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

    with pytest.raises(error, match=message):
        fetch_player_season_stats(league_id=290, season="2026-27")

    assert requested == (["leaderboard"] if stage == "leaderboard" else ["leaderboard", 15, 105])


def test_kss_individual_request_needs_only_player_id(mock_http):
    html = "<html>Ukupno: (6 ut.)</html>"

    def handler(request):
        assert request.method == "GET"
        assert str(request.url) == "https://kss-live.com/s2627/kls/igrac_stat.php?igrac=15"
        return httpx.Response(200, text=html)

    mock_http(handler)
    assert KSSClient().get_player_stats(15) == html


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
    box_scores = fetch_game_stats(games=schedule.contests)

    assert requested == [
        "/leagues/290/public-schedule", "/contests/18328/statistics", "/contests/99999/statistics",
    ]
    assert schedule.league.id == 290
    assert [game.id for game in schedule.contests] == [18328, 18361, 99999]
    assert schedule.contests[0].kss_live_id == 5
    assert schedule.contests[1].status == GameStatus.UNPLAYED
    assert all(isinstance(box_score, GameBoxScore) for box_score in box_scores)
    assert [box_score.contest_id for box_score in box_scores] == [18328, 99999]
    assert box_scores[0].status == "F"
    assert (box_scores[0].first_team.score, box_scores[0].second_team.score) == (61, 77)
    assert box_scores[0].first_team.players[0].player_id == 63
    assert box_scores[0].first_team.totals.points == 61


@pytest.mark.parametrize("state", ["empty", "unplayed", "unknown"])
def test_fetch_game_stats_does_not_request_unfinished_games(mock_http, dscore_payloads, state):
    schedule_payload, _ = dscore_payloads
    completed, unplayed = schedule_payload["contests"]
    schedule_payload["contests"] = [] if state == "empty" else [unplayed]
    if state == "unknown":
        unplayed["score"] = completed["score"]  # Score without a winner.
    requested = []

    def handler(request):
        requested.append(request.url.path)
        assert request.url.path == "/leagues/290/public-schedule"
        return httpx.Response(200, json=schedule_payload)

    mock_http(handler)
    schedule = fetch_schedule(league_id=290)
    box_scores = fetch_game_stats(games=schedule.contests)

    assert requested == ["/leagues/290/public-schedule"]
    assert len(schedule.contests) == (0 if state == "empty" else 1)
    assert box_scores == []


@pytest.mark.parametrize("failure, error, message", [
    ("schedule_http", httpx.HTTPStatusError, "404"),
    ("schedule_json", ValueError, "Expecting value"),
    ("schedule_duplicate", ValueError, "contest IDs must be unique"),
    ("statistics_http", httpx.HTTPStatusError, "404"),
    ("statistics_missing", KeyError, "boxscore"),
    ("statistics_math", ValueError, "points must match made shots"),
])
def test_fetch_game_stats_stops_on_failure(mock_http, dscore_payloads, failure, error, message):
    schedule_payload, statistics = dscore_payloads
    # Leave another completed game after the first, to verify failure stops fetching.
    second = copy.deepcopy(schedule_payload["contests"][0])
    second.update(id=99999, kss_live_id=999)
    schedule_payload["contests"].append(second)
    if failure == "schedule_duplicate":
        schedule_payload["contests"].append(copy.deepcopy(second))
    elif failure == "statistics_math":
        statistics["boxscore"]["d_igraci"][0]["po"] = "999"
    requested = []

    def handler(request):
        requested.append(request.url.path)
        is_schedule = request.url.path == "/leagues/290/public-schedule"
        if failure == ("schedule_http" if is_schedule else "statistics_http"):
            return httpx.Response(404)
        if is_schedule and failure == "schedule_json":
            return httpx.Response(200, text="<html>Unavailable</html>")
        if not is_schedule and failure == "statistics_missing":
            return httpx.Response(200, json={"id": 18328})
        return httpx.Response(200, json=schedule_payload if is_schedule else statistics)

    mock_http(handler)

    with pytest.raises(error, match=message):
        if failure.startswith("schedule_"):
            fetch_schedule(league_id=290)
        else:
            fetch_game_stats(games=parse_schedule(schedule_payload).contests)

    assert requested == (["/leagues/290/public-schedule"] if failure.startswith("schedule_") else [
        "/contests/18328/statistics",
    ])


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

    assert requested == ["/leagues/290/public-schedule"]
    assert [game.id for game in schedule.contests] == [18328, 18361]
    assert schedule.contests[0].kss_live_id == 5


def test_fetch_game_stats_only_requests_completed_supplied_games(mock_http, dscore_payloads):
    schedule_payload, statistics = dscore_payloads
    schedule = parse_schedule(schedule_payload)
    completed, unplayed = schedule.contests
    second = completed.model_copy(update={"id": 99999, "kss_live_id": 999})
    requested = []

    def handler(request):
        assert request.method == "GET"
        requested.append(request.url.path)
        contest_id = int(request.url.path.split("/")[2])
        assert request.url.path == f"/contests/{contest_id}/statistics"
        return httpx.Response(200, json={**statistics, "id": contest_id})

    mock_http(handler)
    box_scores = fetch_game_stats(games=[second, unplayed, completed])

    assert requested == ["/contests/99999/statistics", "/contests/18328/statistics"]
    assert [box_score.contest_id for box_score in box_scores] == [99999, 18328]


def test_fetch_game_stats_empty_games_makes_no_requests(mock_http):
    def handler(request):
        pytest.fail(f"unexpected request: {request.url}")

    mock_http(handler)
    assert fetch_game_stats(games=[]) == []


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
