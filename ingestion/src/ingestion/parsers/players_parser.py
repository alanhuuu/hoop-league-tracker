"""Parse KSS leaderboard HTML into validated cumulative player total count stats."""

from urllib.parse import parse_qs, urlsplit

from bs4 import BeautifulSoup, Tag

from ingestion.models import KSSLeaderboard, KSSPlayerTotalCountStats


def _parse_player_total_count_stats(row: Tag) -> KSSPlayerTotalCountStats:
    cells = row.find_all("td", recursive=False)
    if len(cells) != 17:
        raise ValueError("KSS player rows must contain 17 cells")

    player_stat_link = cells[0].find("a", href=True)
    if player_stat_link is None:
        raise ValueError("KSS player row is missing a player link")
    player_ids = parse_qs(urlsplit(player_stat_link["href"]).query).get("igrac")
    if not player_ids or len(player_ids) != 1:
        raise ValueError("KSS player link must contain one igrac ID")

    values = [cell.get_text(strip=True) for cell in cells]
    free_throws_made, free_throws_attempted = map(int, values[3].split("/"))
    two_pointers_made, two_pointers_attempted = map(int, values[5].split("/"))
    three_pointers_made, three_pointers_attempted = map(int, values[7].split("/"))
    field_goals_made, field_goals_attempted = map(int, values[9].split("/"))
    offensive_rebounds, defensive_rebounds, total_rebounds = map(int, values[11].split("/"))
    steals, turnovers = map(int, values[12].split("/"))
    blocks, blocks_received = map(int, values[14].split("/"))
    fouls_committed, fouls_drawn = map(int, values[15].split("/"))

    return KSSPlayerTotalCountStats(
        player_id=int(player_ids[0]),
        player_name=player_stat_link.get_text(" ", strip=True),
        efficiency_index=int(values[1]),
        points=int(values[2]),
        free_throws_made=free_throws_made,
        free_throws_attempted=free_throws_attempted,
        free_throw_percentage=float(values[4]),
        two_pointers_made=two_pointers_made,
        two_pointers_attempted=two_pointers_attempted,
        two_point_percentage=float(values[6]),
        three_pointers_made=three_pointers_made,
        three_pointers_attempted=three_pointers_attempted,
        three_point_percentage=float(values[8]),
        field_goals_made=field_goals_made,
        field_goals_attempted=field_goals_attempted,
        field_goal_percentage=float(values[10]),
        offensive_rebounds=offensive_rebounds,
        defensive_rebounds=defensive_rebounds,
        total_rebounds=total_rebounds,
        steals=steals,
        turnovers=turnovers,
        assists=int(values[13]),
        blocks=blocks,
        blocks_received=blocks_received,
        fouls_committed=fouls_committed,
        fouls_drawn=fouls_drawn,
        minutes=int(values[16]),
    )


def parse_kss_leaderboard(html: str) -> KSSLeaderboard:
    """Parse cumulative total count stats, raising on missing structure or invalid player rows."""
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.table-stats")
    body = table.find("tbody", recursive=False) if table is not None else None
    if body is None:
        raise ValueError("KSS leaderboard table or tbody is missing")

    return KSSLeaderboard(
        total_count_stats=[_parse_player_total_count_stats(row) for row in body.find_all("tr", recursive=False)]
    )
