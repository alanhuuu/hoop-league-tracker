"""Validated models for DScore games and KSS player statistics."""

import re
from datetime import datetime, timezone
from enum import Enum
from typing import Annotated

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    HttpUrl,
    StrictInt,
    StringConstraints,
    ValidationInfo,
    computed_field,
    field_validator,
    model_validator,
)

from ingestion.normalization.translations import (
    BOX_SCORE_ROW_ALIASES,
    GAME_BOX_SCORE_ALIASES,
    TEAM_BOX_SCORE_ALIASES,
)


# Shared validation types

PositiveInteger = Annotated[int, Field(strict=True, gt=0)]
NonNegativeInteger = Annotated[int, Field(strict=True, ge=0)]
NonBlankString = Annotated[str, StringConstraints(strict=True, pattern=r"\S")]


# DScore schedules: leagues, teams, games and scores

class GameStatus(str, Enum):
    COMPLETED = "completed"
    UNPLAYED = "unplayed"
    UNKNOWN = "unknown"
    POSTPONED = "postponed"


def _utc_now() -> datetime:
    """Clock used to distinguish upcoming fixtures from elapsed unscored games."""
    return datetime.now(timezone.utc)


class League(BaseModel):
    id: PositiveInteger
    name: NonBlankString
    type: StrictInt
    kss_live_slug: NonBlankString | None = None
    genius_competition_id: PositiveInteger | None = None


class Team(BaseModel):
    id: PositiveInteger
    name: NonBlankString
    logo: HttpUrl | None = None


class Score(BaseModel):
    """Period scores; required overtime keys may explicitly contain null."""

    id: PositiveInteger
    first_team_q1: NonNegativeInteger = Field(alias="A1")
    first_team_q2: NonNegativeInteger = Field(alias="A2")
    first_team_q3: NonNegativeInteger = Field(alias="A3")
    first_team_q4: NonNegativeInteger = Field(alias="A4")
    second_team_q1: NonNegativeInteger = Field(alias="B1")
    second_team_q2: NonNegativeInteger = Field(alias="B2")
    second_team_q3: NonNegativeInteger = Field(alias="B3")
    second_team_q4: NonNegativeInteger = Field(alias="B4")
    first_team_overtime: NonNegativeInteger | None = Field(alias="A_extra")
    second_team_overtime: NonNegativeInteger | None = Field(alias="B_extra")

    @property
    def first_team_total_pts(self) -> int:
        return (
            self.first_team_q1
            + self.first_team_q2
            + self.first_team_q3
            + self.first_team_q4
            + (self.first_team_overtime or 0)
        )

    @property
    def second_team_total_pts(self) -> int:
        return (
            self.second_team_q1
            + self.second_team_q2
            + self.second_team_q3
            + self.second_team_q4
            + (self.second_team_overtime or 0)
        )


class Game(BaseModel):
    id: PositiveInteger
    round: Annotated[int, Field(strict=True, gt=0)]
    time: AwareDatetime
    first_team_id: PositiveInteger
    second_team_id: PositiveInteger
    first_team: Team
    second_team: Team
    status: GameStatus
    score: Score | None
    winner: Team | None
    kss_live_id: PositiveInteger | None = None
    genius_match_id: PositiveInteger | None = None
    is_forfeit: bool | None = Field(default=None, strict=True)

    @model_validator(mode="before")
    @classmethod
    def classify_status(cls, data: object, info: ValidationInfo) -> object:
        """Preserve explicit postponements and classify other fixtures by results/time.

        Validation context may supply an aware ``now`` for a historical snapshot.
        Conflicting postponement/result signals are reported as invalid records.
        """
        if not isinstance(data, dict):
            return data
        score = data.get("score")
        winner = data.get("winner")
        if data.get("status") == GameStatus.POSTPONED:
            if score is not None or winner is not None:
                raise ValueError("postponed game must not have a score or winner")
            status = GameStatus.POSTPONED
        elif score is not None and winner is not None:
            status = GameStatus.COMPLETED
        elif score is None and winner is None:
            scheduled_time = cls.parse_time(data.get("time"))
            now = (info.context or {}).get("now") or _utc_now()
            if not isinstance(now, datetime) or now.tzinfo is None or now.utcoffset() is None:
                raise ValueError("classification time must be a timezone-aware datetime")
            # Naive fixture times are rejected by the field's AwareDatetime validator.
            status = (
                GameStatus.UNPLAYED
                if scheduled_time.tzinfo is not None
                and scheduled_time.utcoffset() is not None
                and scheduled_time > now
                else GameStatus.UNKNOWN
            )
        else:
            status = GameStatus.UNKNOWN
        return {**data, "status": status}

    @field_validator("time", mode="before")
    @classmethod
    def parse_time(cls, value: object) -> datetime:
        """Accept ISO timestamps, not Pydantic's numeric epoch coercions."""
        if isinstance(value, str):
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if not isinstance(value, datetime):
            raise ValueError("time must be an ISO timestamp or datetime")
        return value

    @model_validator(mode="after")
    def validate_teams_and_winner(self) -> "Game":
        if self.first_team_id != self.first_team.id:
            raise ValueError("first_team_id does not match first_team.id")
        if self.second_team_id != self.second_team.id:
            raise ValueError("second_team_id does not match second_team.id")
        if self.first_team_id == self.second_team_id:
            raise ValueError("a contest must have two different teams")
        if self.winner is not None:
            if self.winner.id not in (self.first_team_id, self.second_team_id):
                raise ValueError("winner must be one of the contest's teams")
            # Forfeit scoring rules are unverified; retain that source flag.
            if self.score is not None and not self.is_forfeit:
                first = self.score.first_team_total_pts
                second = self.score.second_team_total_pts
                expected = self.first_team_id if first > second else self.second_team_id
                if first == second or self.winner.id != expected:
                    raise ValueError("winner does not match the higher score")
        return self


class LeagueSchedule(BaseModel):
    """Core schedule fields; unrelated API metadata is ignored."""

    league: League
    contests: list[Game]

    @field_validator("contests")
    @classmethod
    def validate_unique_contests(cls, contests: list[Game]) -> list[Game]:
        ids = [contest.id for contest in contests]
        if len(ids) != len(set(ids)):
            raise ValueError("contest IDs must be unique within a schedule")
        return contests


# Box-score statistics: shared fields and DScore value parsing

def _parse_box_score_integer(value: object) -> object:
    if isinstance(value, str) and re.fullmatch(r"-?[0-9]+", value):
        return int(value)
    return value


def _parse_box_score_percentage(value: object) -> object:
    if isinstance(value, str) and re.fullmatch(r"[0-9]+%", value):
        return int(value[:-1])
    return value


BoxScoreCount = Annotated[NonNegativeInteger, BeforeValidator(_parse_box_score_integer)]
BoxScoreId = Annotated[PositiveInteger, BeforeValidator(_parse_box_score_integer)]
BoxScorePercentage = Annotated[
    int, Field(strict=True, ge=0, le=100), BeforeValidator(_parse_box_score_percentage)
]


class BoxScore(BaseModel):
    """Statistics shared by player rows and source-reported team totals."""

    model_config = ConfigDict(
        alias_generator=lambda field: BOX_SCORE_ROW_ALIASES.get(field, field),
        populate_by_name=True,
        extra="forbid",
    )

    minutes: BoxScoreCount
    points: BoxScoreCount
    efficiency_index: Annotated[StrictInt, BeforeValidator(_parse_box_score_integer)]
    free_throws_made: BoxScoreCount
    free_throws_attempted: BoxScoreCount
    free_throw_percentage: BoxScorePercentage
    two_pointers_made: BoxScoreCount
    two_pointers_attempted: BoxScoreCount
    two_point_percentage: BoxScorePercentage
    three_pointers_made: BoxScoreCount
    three_pointers_attempted: BoxScoreCount
    three_point_percentage: BoxScorePercentage
    field_goals_made: BoxScoreCount
    field_goals_attempted: BoxScoreCount
    field_goal_percentage: BoxScorePercentage
    offensive_rebounds: BoxScoreCount
    defensive_rebounds: BoxScoreCount
    steals: BoxScoreCount
    turnovers: BoxScoreCount
    assists: BoxScoreCount
    blocks: BoxScoreCount
    blocks_received: BoxScoreCount
    fouls_committed: BoxScoreCount
    fouls_drawn: BoxScoreCount

    @model_validator(mode="after")
    def validate_shooting(self) -> "BoxScore":
        if (
            self.free_throws_made > self.free_throws_attempted
            or self.two_pointers_made > self.two_pointers_attempted
            or self.three_pointers_made > self.three_pointers_attempted
            or self.field_goals_made > self.field_goals_attempted
        ):
            raise ValueError("made shots cannot exceed attempted shots")
        if (
            self.field_goals_made != self.two_pointers_made + self.three_pointers_made
            or self.field_goals_attempted
            != self.two_pointers_attempted + self.three_pointers_attempted
        ):
            raise ValueError("field goals must match two-point and three-point shooting")
        if self.points != (
            self.free_throws_made + 2 * self.two_pointers_made + 3 * self.three_pointers_made
        ):
            raise ValueError("points must match made shots")
        return self


# DScore game box scores: teams and game details


class PlayerGameStats(BoxScore):
    """One DScore performance; its enclosing team and contest supply context."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    player_id: BoxScoreId = Field(alias="igrac_id")
    player_name: NonBlankString = Field(alias="igrac_ime")

    @computed_field
    @property
    def total_rebounds(self) -> int:
        return self.offensive_rebounds + self.defensive_rebounds


class TeamBoxScore(BaseModel):
    """Box-score team identity, period scores, and team totals.

    ``id`` preserves DScore's ``d_id``/``g_id`` in the box-score namespace,
    distinct from schedule team IDs. Match teams by contest ID and team side.
    Player rows retain their game-specific team membership.
    """

    model_config = ConfigDict(
        alias_generator=lambda field: TEAM_BOX_SCORE_ALIASES.get(field, field),
        populate_by_name=True,
    )

    id: BoxScoreId
    name: NonBlankString
    score: BoxScoreCount
    first_quarter_points: BoxScoreCount
    second_quarter_points: BoxScoreCount
    third_quarter_points: BoxScoreCount
    fourth_quarter_points: BoxScoreCount
    overtime_points: BoxScoreCount | None
    totals: BoxScore
    players: list[PlayerGameStats] = Field(alias="igraci", min_length=1)

    @model_validator(mode="after")
    def validate_player_points(self) -> "TeamBoxScore":
        if self.score != self.totals.points or sum(player.points for player in self.players) != self.score:
            raise ValueError("player points and team totals must match the team score")
        return self


class GameBoxScore(BaseModel):
    model_config = ConfigDict(
        alias_generator=lambda field: GAME_BOX_SCORE_ALIASES.get(field, field),
        populate_by_name=True,
    )

    contest_id: PositiveInteger
    message: str
    status: NonBlankString
    first_referee: str
    second_referee: str
    third_referee: str
    delegate: str
    spectators: BoxScoreCount
    first_team: TeamBoxScore
    second_team: TeamBoxScore

    @model_validator(mode="after")
    def validate_teams(self) -> "GameBoxScore":
        if self.first_team.id == self.second_team.id:
            raise ValueError("a box score must have two different teams")
        ids = [player.player_id for team in (self.first_team, self.second_team) for player in team.players]
        if len(ids) != len(set(ids)):
            raise ValueError("player IDs must be unique within a game")
        return self


# KSS individual players: published season summaries

class PlayerCountStats(BoxScore):
    """Published KSS season counting statistics, including total rebounds."""

    free_throw_percentage: float = Field(strict=True, ge=0, le=100)
    two_point_percentage: float = Field(strict=True, ge=0, le=100)
    three_point_percentage: float = Field(strict=True, ge=0, le=100)
    field_goal_percentage: float = Field(strict=True, ge=0, le=100)
    total_rebounds: NonNegativeInteger

    @model_validator(mode="after")
    def validate_rebounds(self) -> "PlayerCountStats":
        if self.total_rebounds != self.offensive_rebounds + self.defensive_rebounds:
            raise ValueError("total rebounds must match offensive and defensive rebounds")
        return self


NonNegativeAverage = Annotated[float, Field(strict=True, ge=0, allow_inf_nan=False)]
ShootingPercentage = Annotated[float, Field(strict=True, ge=0, le=100)]


class PlayerSeasonAverages(BaseModel):
    """Published decimal averages; rounded values need not satisfy box-score math."""

    model_config = ConfigDict(extra="forbid")

    minutes: NonNegativeAverage
    points: NonNegativeAverage
    efficiency_index: float = Field(strict=True, allow_inf_nan=False)
    free_throws_made: NonNegativeAverage
    free_throws_attempted: NonNegativeAverage
    free_throw_percentage: ShootingPercentage
    two_pointers_made: NonNegativeAverage
    two_pointers_attempted: NonNegativeAverage
    two_point_percentage: ShootingPercentage
    three_pointers_made: NonNegativeAverage
    three_pointers_attempted: NonNegativeAverage
    three_point_percentage: ShootingPercentage
    field_goals_made: NonNegativeAverage
    field_goals_attempted: NonNegativeAverage
    field_goal_percentage: ShootingPercentage
    offensive_rebounds: NonNegativeAverage
    defensive_rebounds: NonNegativeAverage
    total_rebounds: NonNegativeAverage
    steals: NonNegativeAverage
    turnovers: NonNegativeAverage
    assists: NonNegativeAverage
    blocks: NonNegativeAverage
    blocks_received: NonNegativeAverage
    fouls_committed: NonNegativeAverage
    fouls_drawn: NonNegativeAverage

    @model_validator(mode="after")
    def validate_shooting(self) -> "PlayerSeasonAverages":
        # Rounding can affect sums, but preserves made <= attempted.
        if (
            self.free_throws_made > self.free_throws_attempted
            or self.two_pointers_made > self.two_pointers_attempted
            or self.three_pointers_made > self.three_pointers_attempted
            or self.field_goals_made > self.field_goals_attempted
        ):
            raise ValueError("made shots cannot exceed attempted shots")
        return self


class PlayerSeasonStats(BaseModel):
    """One player's season snapshot; leaderboards read its totals directly."""

    player_id: PositiveInteger
    player_name: NonBlankString
    league_id: PositiveInteger
    season: NonBlankString
    team_name: NonBlankString
    games_played: NonNegativeInteger
    totals: PlayerCountStats
    averages: PlayerSeasonAverages
