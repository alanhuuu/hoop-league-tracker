"""Exercise source requests and shared retry behavior without network access."""

from urllib.parse import parse_qs

import httpx
import pytest

from ingestion import http_client
from ingestion.sources.dscore import DScoreClient
from ingestion.sources.kss_live import KSSClient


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
            "ord": ["..."],
            "kolo_min": [""],
            "kolo_max": [""],
            "max_broj": ["999"],
            "Submit": ["Izračunaj"],
            "id": ["1"],
        }
        return httpx.Response(200, text=html)

    mock_http(handler)
    assert KSSClient().get_league_player_stats() == html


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

    assert KSSClient().get_league_player_stats() == "stats"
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
