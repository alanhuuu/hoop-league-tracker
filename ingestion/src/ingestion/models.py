"""Validated models for DScore's public schedule response."""

from datetime import datetime
from enum import Enum
from typing import Annotated

from pydantic import (
    AwareDatetime,
    BaseModel,
    Field,
    HttpUrl,
    StrictInt,
    StringConstraints,
    field_validator,
    model_validator,
)


PositiveInteger = Annotated[int, Field(strict=True, gt=0)]
NonNegativeInteger = Annotated[int, Field(strict=True, ge=0)]
NonBlankString = Annotated[str, StringConstraints(strict=True, pattern=r"\S")]


class GameStatus(str, Enum):
    COMPLETED = "completed"
    UNPLAYED = "unplayed"
    UNKNOWN = "unknown"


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
    def classify_status(cls, data: object) -> object:
        """Replace source status with a classification based on recorded results."""
        if not isinstance(data, dict):
            return data
        score = data.get("score")
        winner = data.get("winner")
        if score is not None and winner is not None:
            status = GameStatus.COMPLETED
        elif score is None and winner is None:
            status = GameStatus.UNPLAYED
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
