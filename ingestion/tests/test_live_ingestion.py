"""Opt-in checks against real upstream services; normal test runs stay offline.

Run from the repository root:
    RUN_LIVE_INGESTION=1 .venv/bin/python -m pytest \
        ingestion/tests/test_live_ingestion.py -v -s --basetemp=/tmp/ingestion-live

Responses, normalized records and summaries are retained under pytest's temp
directory. Requests are sequential, spaced at least 1.5 seconds apart, and use
the production HTTP client's bounded retry and stop-on-429 behavior.
"""

import json
import os
import time
from collections import Counter
from datetime import datetime, timezone

import pytest

from ingestion import http_client
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule
from ingestion.models import GameStatus, LeagueSchedule, PlayerSeasonStats
from ingestion.parsers.players_parser import parse_league_players
from ingestion.sources import kss_live


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_LIVE_INGESTION") != "1",
    reason="Set RUN_LIVE_INGESTION=1 to contact KSS and DScore",
)


@pytest.fixture
def live_capture(monkeypatch, tmp_path):
    """Record actual HTTP responses without replacing the network transport."""
    original_request = http_client.request
    responses = []
    last_started = 0.0

    def recording_request(method, url, **kwargs):
        nonlocal last_started
        time.sleep(max(0, 1.5 - (time.monotonic() - last_started)))
        last_started = time.monotonic()
        response = original_request(method, url, **kwargs)
        number = len(responses) + 1
        suffix = "json" if "application/json" in response.headers.get("content-type", "") else "html"
        filename = f"response-{number:03d}.{suffix}"
        (tmp_path / filename).write_bytes(response.content)
        responses.append(response)
        manifest.append({
            "method": method, "url": url, "status": response.status_code,
            "retrieved_at": datetime.now(timezone.utc).isoformat(), "file": filename,
        })
        print(f"[{number}] {response.status_code} {url}", flush=True)
        return response

    manifest = []
    monkeypatch.setattr(http_client, "request", recording_request)
    # KSS imports request directly; DScore's get_json resolves it in http_client.
    monkeypatch.setattr(kss_live, "request", recording_request)
    print(f"Artifacts: {tmp_path}", flush=True)
    try:
        yield tmp_path, responses
    finally:
        (tmp_path / "requests.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def save_json(directory, name, data):
    (directory / name).write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def test_live_dscore_schedule_and_all_completed_box_scores(live_capture):
    directory, responses = live_capture
    schedule_result = fetch_schedule(league_id=290)
    assert schedule_result.status == "success", schedule_result.failures
    schedule = LeagueSchedule(league=schedule_result.league, contests=schedule_result.records)
    save_json(directory, "schedule.json", schedule.model_dump(mode="json", by_alias=True))
    assert schedule.league.id == 290
    assert schedule.contests, "Live schedule unexpectedly empty"
    assert LeagueSchedule.model_validate_json(schedule.model_dump_json(by_alias=True)) == schedule

    completed = [game for game in schedule.contests if game.status == GameStatus.COMPLETED]
    assert completed, "Expected completed games in this season"
    result = fetch_game_stats(games=schedule.contests)
    assert result.status == "success", result.failures
    box_scores = result.records
    save_json(directory, "box-scores.json", [box.model_dump(mode="json") for box in box_scores])
    assert [box.contest_id for box in box_scores] == [game.id for game in completed]
    assert len(responses) == 1 + len(completed)

    for game, box, response in zip(completed, box_scores, responses[1:], strict=True):
        context = response.json()
        assert context["id"] == game.id
        assert context["league"]["id"] == schedule.league.id
        assert context["round"] == game.round
        assert datetime.fromisoformat(context["time"].replace("Z", "+00:00")) == game.time
        assert box.status == "F", f"Contest {game.id} has a non-final box score"
        for side, team, score in (
            ("first_team", box.first_team, game.score.first_team_total_pts),
            ("second_team", box.second_team, game.score.second_team_total_pts),
        ):
            assert context[side]["name"] == getattr(game, side).name
            assert team.players, f"Contest {game.id}: {side} has no player rows"
            assert team.score == team.totals.points == score
            assert sum((team.first_quarter_points, team.second_quarter_points,
                        team.third_quarter_points, team.fourth_quarter_points,
                        team.overtime_points or 0)) == score
            assert sum(player.points for player in team.players) == score

    summary = {
        "league_id": schedule.league.id,
        "schedule_games": len(schedule.contests),
        "statuses": dict(Counter(game.status.value for game in schedule.contests)),
        "final_box_scores": len(box_scores),
        "player_rows": sum(len(team.players) for box in box_scores for team in (box.first_team, box.second_team)),
        "requests": len(responses),
    }
    save_json(directory, "summary.json", summary)
    print(json.dumps(summary), flush=True)


def test_live_kss_discovery_and_all_player_season_snapshots(live_capture):
    directory, responses = live_capture
    result = fetch_player_season_stats(league_id=290, season="2026-27")
    assert result.status == "success", result.failures
    snapshots = result.records
    save_json(directory, "player-seasons.json", [snapshot.model_dump(mode="json") for snapshot in snapshots])
    discovery = parse_league_players(responses[0].text)
    assert discovery.status == "success", discovery.failures
    discovered = dict(discovery.records)
    assert discovered, "Live leaderboard unexpectedly empty"
    assert [snapshot.player_id for snapshot in snapshots] == list(discovered)
    assert len(responses) == 1 + len(discovered)

    history_differences = []
    for snapshot in snapshots:
        assert (snapshot.league_id, snapshot.season) == (290, "2026-27")
        assert snapshot.player_name.casefold() == discovered[snapshot.player_id].casefold()
        assert PlayerSeasonStats.model_validate_json(snapshot.model_dump_json()) == snapshot
        ids = [game.kss_live_id for game in snapshot.games]
        assert len(ids) == len(set(ids)), f"Player {snapshot.player_id} has duplicate games"
        # Published footers can differ from history. Preserve them and report
        # differences instead of replacing the source's season statistics.
        differences = {}
        for name in type(snapshot.totals).model_fields:
            if "percentage" in name:
                continue
            total = sum(getattr(game, name) for game in snapshot.games)
            published = getattr(snapshot.totals, name)
            if total != published:
                differences[name] = {"published": published, "history": total}
        if len(snapshot.games) != snapshot.games_played:
            differences["games_played"] = {"published": snapshot.games_played, "history": len(snapshot.games)}
        if differences:
            history_differences.append({"player_id": snapshot.player_id, "differences": differences})

    summary = {
        "league_id": 290, "season": "2026-27", "discovered_players": len(discovered),
        "player_snapshots": len(snapshots),
        "zero_game_players": sum(snapshot.games_played == 0 for snapshot in snapshots),
        "history_differences": history_differences, "requests": len(responses),
    }
    save_json(directory, "summary.json", summary)
    print(json.dumps({key: len(value) if key == "history_differences" else value for key, value in summary.items()}), flush=True)
