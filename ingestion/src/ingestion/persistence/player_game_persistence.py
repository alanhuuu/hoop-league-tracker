"""Persist one complete DScore player box score using a caller-owned transaction."""

from psycopg import Connection
from psycopg.rows import dict_row

from ingestion.models import GameBoxScore


def save_player_game_stats(conn: Connection, box_score: GameBoxScore) -> None:
    """Insert new performances and update changed player-game rows in place.

    Schedule IDs supply the team and competition context. Unchanged rows and
    players omitted from the response are left untouched. The caller must
    save the team box scores in this same transaction and owns commit/rollback.
    """
    if box_score.status != "F":
        raise ValueError("player box score is not final")
    with conn.cursor(row_factory=dict_row) as cursor:
        game = cursor.execute(
            "SELECT league_id, season, first_team_id, second_team_id, "
            "first_team_name, second_team_name FROM games WHERE contest_id = %s",
            (box_score.contest_id,),
        ).fetchone()
        if game is None:
            raise ValueError(f"No schedule game found for contest {box_score.contest_id}")
        first = game["first_team_name"] or box_score.first_team.name
        second = game["second_team_name"] or box_score.second_team.name
        rows = [
            {
                **player.model_dump(by_alias=False),
                "contest_id": box_score.contest_id,
                "league_id": game["league_id"], "season": game["season"],
                "team_id": game[f"{side}_team_id"],
                "team_name": first if side == "first" else second,
                "matchup": f"{first} – {second}",
            }
            for side, team in (("first", box_score.first_team), ("second", box_score.second_team))
            for player in team.players
        ]
        cursor.executemany(
            """
            INSERT INTO player_game_stats AS saved (
                player_id, player_name, team_id, team_name, league_id, season, contest_id, matchup,
                minutes, points, efficiency_index,
                free_throws_made, free_throws_attempted, free_throw_percentage,
                two_pointers_made, two_pointers_attempted, two_point_percentage,
                three_pointers_made, three_pointers_attempted, three_point_percentage,
                field_goals_made, field_goals_attempted, field_goal_percentage,
                offensive_rebounds, defensive_rebounds, total_rebounds,
                steals, turnovers, assists, blocks, blocks_received,
                fouls_committed, fouls_drawn
            ) VALUES (
                %(player_id)s, %(player_name)s, %(team_id)s, %(team_name)s, %(league_id)s, %(season)s, %(contest_id)s, %(matchup)s,
                %(minutes)s, %(points)s, %(efficiency_index)s,
                %(free_throws_made)s, %(free_throws_attempted)s, %(free_throw_percentage)s,
                %(two_pointers_made)s, %(two_pointers_attempted)s, %(two_point_percentage)s,
                %(three_pointers_made)s, %(three_pointers_attempted)s, %(three_point_percentage)s,
                %(field_goals_made)s, %(field_goals_attempted)s, %(field_goal_percentage)s,
                %(offensive_rebounds)s, %(defensive_rebounds)s, %(total_rebounds)s,
                %(steals)s, %(turnovers)s, %(assists)s, %(blocks)s, %(blocks_received)s,
                %(fouls_committed)s, %(fouls_drawn)s
            )
            ON CONFLICT (player_id, league_id, season, contest_id) DO UPDATE SET
                player_name = EXCLUDED.player_name,
                team_id = EXCLUDED.team_id,
                team_name = EXCLUDED.team_name,
                matchup = EXCLUDED.matchup,
                minutes = EXCLUDED.minutes,
                points = EXCLUDED.points,
                efficiency_index = EXCLUDED.efficiency_index,
                free_throws_made = EXCLUDED.free_throws_made,
                free_throws_attempted = EXCLUDED.free_throws_attempted,
                free_throw_percentage = EXCLUDED.free_throw_percentage,
                two_pointers_made = EXCLUDED.two_pointers_made,
                two_pointers_attempted = EXCLUDED.two_pointers_attempted,
                two_point_percentage = EXCLUDED.two_point_percentage,
                three_pointers_made = EXCLUDED.three_pointers_made,
                three_pointers_attempted = EXCLUDED.three_pointers_attempted,
                three_point_percentage = EXCLUDED.three_point_percentage,
                field_goals_made = EXCLUDED.field_goals_made,
                field_goals_attempted = EXCLUDED.field_goals_attempted,
                field_goal_percentage = EXCLUDED.field_goal_percentage,
                offensive_rebounds = EXCLUDED.offensive_rebounds,
                defensive_rebounds = EXCLUDED.defensive_rebounds,
                total_rebounds = EXCLUDED.total_rebounds,
                steals = EXCLUDED.steals,
                turnovers = EXCLUDED.turnovers,
                assists = EXCLUDED.assists,
                blocks = EXCLUDED.blocks,
                blocks_received = EXCLUDED.blocks_received,
                fouls_committed = EXCLUDED.fouls_committed,
                fouls_drawn = EXCLUDED.fouls_drawn
            WHERE (saved.*) IS DISTINCT FROM (EXCLUDED.*)
            """,
            rows,
        )
