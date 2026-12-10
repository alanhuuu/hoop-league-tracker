"""KSS leaderboard models using published season total count stats."""

import pytest
from pydantic import ValidationError

from ingestion.models import BoxScore, KSSLeaderboard, KSSPlayerTotalCountStats


@pytest.fixture
def total_count_stats_data() -> dict:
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


def test_leaderboard_preserves_total_count_stats_and_decimal_percentages(total_count_stats_data: dict):
    leaderboard = KSSLeaderboard.model_validate({"total_count_stats": [total_count_stats_data]})

    total_count_stats = leaderboard.total_count_stats[0]
    assert isinstance(total_count_stats, BoxScore)
    assert total_count_stats.player_id == 15
    assert total_count_stats.free_throw_percentage == 62.1
    assert total_count_stats.two_point_percentage == 73.7
    assert total_count_stats.field_goal_percentage == 65.7
    assert total_count_stats.total_rebounds == 69
    assert leaderboard.model_dump() == {"total_count_stats": [total_count_stats_data]}


def test_player_accepts_zero_total_count_stats_and_negative_efficiency(total_count_stats_data: dict):
    zero_total_count_stats = {
        key: value if key in ("player_id", "player_name") else 0
        for key, value in total_count_stats_data.items()
    }
    zero_total_count_stats["efficiency_index"] = -1
    assert KSSPlayerTotalCountStats.model_validate(zero_total_count_stats).efficiency_index == -1


@pytest.mark.parametrize("percentage", [-0.1, 100.1, True, None])
def test_player_rejects_invalid_percentage(total_count_stats_data: dict, percentage: object):
    total_count_stats_data["free_throw_percentage"] = percentage
    with pytest.raises(ValidationError):
        KSSPlayerTotalCountStats.model_validate(total_count_stats_data)


def test_player_reuses_box_score_shooting_validation(total_count_stats_data: dict):
    total_count_stats_data["points"] = 109
    with pytest.raises(ValidationError, match="points must match made shots"):
        KSSPlayerTotalCountStats.model_validate(total_count_stats_data)


def test_player_checks_reported_total_rebounds(total_count_stats_data: dict):
    total_count_stats_data["total_rebounds"] = 70
    with pytest.raises(ValidationError, match="total rebounds must match"):
        KSSPlayerTotalCountStats.model_validate(total_count_stats_data)
