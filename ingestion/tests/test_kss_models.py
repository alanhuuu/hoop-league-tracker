"""Player count and average models using published KSS statistics."""

import pytest
from pydantic import ValidationError

from ingestion.models import BoxScore, PlayerCountStats, PlayerSeasonAverages


@pytest.fixture
def total_count_stats_data() -> dict:
    # Avdalovic Marko, player 15, from the December 10 KSS individual player page.
    return {
        "minutes": 174,
        "points": 108,
        "efficiency_index": 167,
        "free_throws_made": 18,
        "free_throws_attempted": 29,
        "free_throw_percentage": 62,
        "two_pointers_made": 42,
        "two_pointers_attempted": 57,
        "two_point_percentage": 74,
        "three_pointers_made": 2,
        "three_pointers_attempted": 10,
        "three_point_percentage": 20,
        "field_goals_made": 44,
        "field_goals_attempted": 67,
        "field_goal_percentage": 66,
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


def test_player_totals_reuse_box_score_validation(total_count_stats_data: dict):
    totals = PlayerCountStats.model_validate(total_count_stats_data)
    assert isinstance(totals, BoxScore)
    assert totals.model_dump() == total_count_stats_data


def test_player_accepts_zero_total_count_stats_and_negative_efficiency(total_count_stats_data: dict):
    zero_total_count_stats = {key: 0 for key in total_count_stats_data}
    zero_total_count_stats["efficiency_index"] = -1
    assert PlayerCountStats.model_validate(zero_total_count_stats).efficiency_index == -1


@pytest.mark.parametrize("percentage", [-0.1, 100.1, True, None])
def test_player_rejects_invalid_percentage(total_count_stats_data: dict, percentage: object):
    total_count_stats_data["free_throw_percentage"] = percentage
    with pytest.raises(ValidationError):
        PlayerCountStats.model_validate(total_count_stats_data)


def test_player_reuses_box_score_shooting_validation(total_count_stats_data: dict):
    total_count_stats_data["points"] = 109
    with pytest.raises(ValidationError, match="points must match made shots"):
        PlayerCountStats.model_validate(total_count_stats_data)


def test_player_checks_reported_total_rebounds(total_count_stats_data: dict):
    total_count_stats_data["total_rebounds"] = 70
    with pytest.raises(ValidationError, match="total rebounds must match"):
        PlayerCountStats.model_validate(total_count_stats_data)


def test_averages_allow_decimals_rounding_and_negative_efficiency(total_count_stats_data: dict):
    data = {
        key: value if key.endswith("_percentage") else round(value / 6, 1)
        for key, value in total_count_stats_data.items()
    }
    data["efficiency_index"] = -0.5
    averages = PlayerSeasonAverages.model_validate(data)
    assert averages.efficiency_index == -0.5
    assert averages.three_pointers_made == 0.3
    assert averages.field_goals_made == 7.3
    assert averages.points == 18


@pytest.mark.parametrize("value", [-0.1, True, None, float("nan"), float("inf")])
def test_averages_reject_invalid_counts(total_count_stats_data: dict, value: object):
    total_count_stats_data["assists"] = value
    with pytest.raises(ValidationError):
        PlayerSeasonAverages.model_validate(total_count_stats_data)
