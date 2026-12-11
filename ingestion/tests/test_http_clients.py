"""Exercise source requests and shared retry behavior without network access."""

from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest
from bs4 import BeautifulSoup

from ingestion import http_client
from ingestion.sources.dscore import DScoreClient
from ingestion.sources.kss_live import KSSClient
from ingestion.player_stats import fetch_player_season_stats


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

    def handler(request):
        if request.method == "POST":
            return httpx.Response(200, text=str(leaderboard))
        assert request.url.path == "/s2627/kls/igrac_stat.php"
        player_id = int(request.url.params["igrac"])
        requested_ids.append(player_id)
        assert player_id in (15, 105)
        return httpx.Response(200, text=player_html if player_id == 15 else str(zero_player))

    mock_http(handler)
    snapshots = fetch_player_season_stats(league_id=290, season="2026-27")

    assert requested_ids == [15, 105]
    assert [(snapshot.player_id, snapshot.league_id, snapshot.season) for snapshot in snapshots] == [
        (15, 290, "2026-27"), (105, 290, "2026-27"),
    ]
    assert snapshots[0].totals.points == 108
    assert snapshots[0].averages.points == 18
    assert snapshots[1].player_name == "Krsmanovic Kosta"
    assert snapshots[1].games_played == snapshots[1].totals.points == 0
    assert snapshots[1].games == []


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
