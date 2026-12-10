"""KSS leaderboard models using published season totals."""

import pytest
from pydantic import ValidationError

from ingestion.models import BoxScore, KSSLeaderboard, KSSPlayerStats


@pytest.fixture
def player_stats() -> dict:
    # Avdalovic Marko, player 15, from the December 10 KSS leaderboard.
    return {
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


def test_leaderboard_preserves_player_totals_and_decimal_percentages(player_stats: dict):
    leaderboard = KSSLeaderboard.model_validate({"players": [player_stats]})

    player = leaderboard.players[0]
    assert isinstance(player, BoxScore)
    assert player.player_id == 15
    assert player.free_throw_percentage == 62.1
    assert player.two_point_percentage == 73.7
    assert player.field_goal_percentage == 65.7
    assert player.total_rebounds == 69
    assert leaderboard.model_dump() == {"players": [player_stats]}


def test_player_accepts_zero_stats_and_negative_efficiency(player_stats: dict):
    zero_stats = {
        key: value if key in ("player_id", "player_name") else 0
        for key, value in player_stats.items()
    }
    zero_stats["efficiency_index"] = -1
    assert KSSPlayerStats.model_validate(zero_stats).efficiency_index == -1


@pytest.mark.parametrize("percentage", [-0.1, 100.1, True, None])
def test_player_rejects_invalid_percentage(player_stats: dict, percentage: object):
    player_stats["free_throw_percentage"] = percentage
    with pytest.raises(ValidationError):
        KSSPlayerStats.model_validate(player_stats)


def test_player_reuses_box_score_shooting_validation(player_stats: dict):
    player_stats["points"] = 109
    with pytest.raises(ValidationError, match="points must match made shots"):
        KSSPlayerStats.model_validate(player_stats)


def test_player_checks_reported_total_rebounds(player_stats: dict):
    player_stats["total_rebounds"] = 70
    with pytest.raises(ValidationError, match="total rebounds must match"):
        KSSPlayerStats.model_validate(player_stats)
