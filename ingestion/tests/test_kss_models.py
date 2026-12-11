"""Player count and average models using published KSS statistics."""

import pytest
from pydantic import ValidationError

from ingestion.models import (
    BoxScore,
    PlayerBoxScore,
    PlayerCountStats,
    PlayerGameStats,
    PlayerSeasonAverages,
)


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


@pytest.fixture(params=[BoxScore, PlayerBoxScore, PlayerCountStats, PlayerGameStats])
def count_stats_model(request, total_count_stats_data: dict):
    """Exercise the shared rules for team totals, players, and season totals."""
    model = request.param
    data = total_count_stats_data.copy()
    if not issubclass(model, PlayerCountStats):
        data.pop("total_rebounds")
    if model is PlayerBoxScore:
        data.update(player_id=15, player_name="Player", jersey_number="4", is_starter=True)
    if model is PlayerGameStats:
        data.update(kss_live_id=1, matchup="Team A - Team B")
    return model, data


@pytest.mark.parametrize("shot_type", [
    "free_throws", "two_pointers", "three_pointers", "field_goals",
])
@pytest.mark.parametrize("zero_attempts", [False, True])
def test_count_stats_reject_made_above_attempted(count_stats_model, shot_type, zero_attempts):
    model, data = count_stats_model
    if zero_attempts:
        data[f"{shot_type}_attempted"] = 0
    data[f"{shot_type}_made"] = data[f"{shot_type}_attempted"] + 1

    with pytest.raises(ValidationError, match="made shots cannot exceed attempted shots"):
        model.model_validate(data)


@pytest.mark.parametrize("field", ["field_goals_made", "field_goals_attempted"])
def test_count_stats_reject_inconsistent_field_goal_totals(count_stats_model, field):
    model, data = count_stats_model
    data[field] += 1

    with pytest.raises(ValidationError, match="field goals must match"):
        model.model_validate(data)


def test_count_stats_reject_inconsistent_points(count_stats_model):
    model, data = count_stats_model
    data["points"] += 1

    with pytest.raises(ValidationError, match="points must match made shots"):
        model.model_validate(data)


def test_count_stats_accept_all_shots_made(count_stats_model):
    model, data = count_stats_model
    for shot_type in ("free_throws", "two_pointers", "three_pointers", "field_goals"):
        data[f"{shot_type}_attempted"] = data[f"{shot_type}_made"]
        data[{
            "free_throws": "free_throw_percentage",
            "two_pointers": "two_point_percentage",
            "three_pointers": "three_point_percentage",
            "field_goals": "field_goal_percentage",
        }[shot_type]] = 100

    model.model_validate(data)


def test_count_stats_accept_zero_shots(count_stats_model, total_count_stats_data):
    model, data = count_stats_model
    data.update({field: 0 for field in total_count_stats_data if field in data})
    data["efficiency_index"] = -1

    model.model_validate(data)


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


@pytest.mark.parametrize("shot_type", [
    "free_throws", "two_pointers", "three_pointers", "field_goals",
])
def test_averages_reject_made_above_attempted(total_count_stats_data: dict, shot_type: str):
    data = {
        key: value if key.endswith("_percentage") else round(value / 6, 1)
        for key, value in total_count_stats_data.items()
    }
    data[f"{shot_type}_made"] = data[f"{shot_type}_attempted"] + 0.1

    with pytest.raises(ValidationError, match="made shots cannot exceed attempted shots"):
        PlayerSeasonAverages.model_validate(data)


def test_averages_accept_zero_attempts(total_count_stats_data: dict):
    data = {key: 0 for key in total_count_stats_data}
    PlayerSeasonAverages.model_validate(data)


@pytest.mark.parametrize("value", [-0.1, True, None, float("nan"), float("inf")])
def test_averages_reject_invalid_counts(total_count_stats_data: dict, value: object):
    total_count_stats_data["assists"] = value
    with pytest.raises(ValidationError):
        PlayerSeasonAverages.model_validate(total_count_stats_data)
