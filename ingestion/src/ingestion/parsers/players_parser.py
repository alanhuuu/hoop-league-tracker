"""Discover KSS players and parse their individual season statistics."""

import re
from urllib.parse import parse_qs, urlsplit

from bs4 import BeautifulSoup, Tag

from ingestion.fetcher.results import IngestionResult, RecordFailure
from ingestion.models import (
    PlayerCountStats,
    PlayerGameStats,
    PlayerSeasonAverages,
    PlayerSeasonStats,
)


def parse_league_players(html: str) -> IngestionResult[tuple[int, str]]:
    """Discover unique (ID, name) pairs and report malformed leaderboard rows.

    A missing table/body raises ValueError; individual row failures do not stop
    discovery. Statistical columns are ignored and first-seen names are kept.
    """
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.table-stats")
    body = table.find("tbody", recursive=False) if table is not None else None
    if body is None:
        raise ValueError("KSS leaderboard table or tbody is missing")

    result = IngestionResult[tuple[int, str]]()
    seen = set()
    for row_number, row in enumerate(body.find_all("tr", recursive=False), start=1):
        player_id = None
        try:
            cell = row.find("td", recursive=False)
            link = cell.find("a", href=True) if cell is not None else None
            if link is None:
                raise ValueError("KSS player row is missing a player link")
            player_ids = parse_qs(urlsplit(link["href"]).query).get("igrac")
            if not player_ids or len(player_ids) != 1:
                raise ValueError("KSS player link must contain one igrac ID")
            player_id = int(player_ids[0])
            player_name = link.get_text(" ", strip=True)
            if player_id <= 0 or not player_name:
                raise ValueError("KSS player ID must be positive and name must not be blank")
        except (ValueError, KeyError, TypeError) as exc:
            result.failures.append(RecordFailure(
                player_id if player_id is not None and player_id > 0 else None,
                type(exc).__name__, str(exc), row_number,
            ))
        else:
            if player_id not in seen:
                seen.add(player_id)
                result.records.append((player_id, player_name))
    return result


def _parse_stat_line(row: Tag, *, averages: bool = False) -> dict[str, int | float]:
    cells = row.find_all("td", recursive=False)
    if len(cells) != 17:
        raise ValueError("KSS player statistics rows must contain 17 cells")
    values = [cell.get_text(strip=True) for cell in cells]
    number = float if averages else int
    stats = {
        "efficiency_index": number(values[1]),
        "points": number(values[2]),
        "assists": number(values[13]),
        "minutes": number(values[16]),
    }
    for index, made, attempted, percentage in (
        (3, "free_throws_made", "free_throws_attempted", "free_throw_percentage"),
        (5, "two_pointers_made", "two_pointers_attempted", "two_point_percentage"),
        (7, "three_pointers_made", "three_pointers_attempted", "three_point_percentage"),
        (9, "field_goals_made", "field_goals_attempted", "field_goal_percentage"),
    ):
        stats[made], stats[attempted] = map(number, values[index].split("/"))
        stats[percentage] = float(values[index + 1].removesuffix("%"))
    for index, first, second in (
        (11, "offensive_rebounds", "defensive_rebounds"),
        (12, "steals", "turnovers"),
        (14, "blocks", "blocks_received"),
        (15, "fouls_committed", "fouls_drawn"),
    ):
        stats[first], stats[second] = map(number, values[index].split("/"))
    stats["total_rebounds"] = stats["offensive_rebounds"] + stats["defensive_rebounds"]
    return stats


def parse_player_stats(html: str, player_id: int, *, league_id: int, season: str) -> PlayerSeasonStats:
    """Use the requested player ID and competition context, absent from the HTML."""
    soup = BeautifulSoup(html, "html.parser")
    heading = soup.select_one(".team-meta__name")
    table = soup.select_one("table.table-stats")
    body = table.find("tbody", recursive=False) if table is not None else None
    footer = table.find("tfoot", recursive=False) if table is not None else None

    if heading is None or body is None or footer is None:
        raise ValueError("KSS player heading, table body or footer is missing")

    identity = re.fullmatch(r"(.+)\s+\((.+)\)", heading.get_text(" ", strip=True))
    if identity is None:
        raise ValueError("KSS player heading must contain a name and team")

    summary_rows = footer.find_all("tr", recursive=False)
    if len(summary_rows) != 2:
        raise ValueError("KSS player footer must contain totals and averages")

    totals_row, averages_row = summary_rows
    totals_label = totals_row.find("td")
    averages_label = averages_row.find("td")

    games_played_match = re.fullmatch(r"Ukupno:\s*\((\d+) ut\.\)", totals_label.get_text(strip=True)) if totals_label is not None else None
    if (games_played_match is None or averages_label is None or averages_label.get_text(strip=True) != "Prosek:"):
        raise ValueError("KSS player footer labels or games played are missing")

    games_played = int(games_played_match[1])
    totals = PlayerCountStats.model_validate(_parse_stat_line(totals_row))
    averages = _parse_stat_line(averages_row, averages=True)

    # KSS omits combined rebounds; use totals/GP rather than sum rounded averages.
    averages["total_rebounds"] = (
        round(totals.total_rebounds / games_played, 1) if games_played else 0
    )

    games = []
    for row in body.find_all("tr", recursive=False):
        stats = _parse_stat_line(row)
        link = row.find("td").find("a", href=True)
        if link is None:
            raise ValueError("KSS player game row is missing a box-score link")
        game_ids = parse_qs(urlsplit(link["href"]).query).get("id")
        if not game_ids or len(game_ids) != 1:
            raise ValueError("KSS player game link must contain one game ID")
        games.append(PlayerGameStats(
            kss_live_id=int(game_ids[0]),
            matchup=link.get_text(" ", strip=True),
            **stats,
        ))

    return PlayerSeasonStats(
        player_id=player_id,
        player_name=identity[1].strip(),
        league_id=league_id,
        season=season,
        team_name=identity[2].strip(),
        games_played=games_played,
        games=games,
        totals=totals,
        averages=PlayerSeasonAverages.model_validate(averages),
    )
