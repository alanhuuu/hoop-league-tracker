"""English field names and their DScore box-score aliases."""

BOX_SCORE_ROW_ALIASES = {
    "player_id": "igrac_id",
    "player_name": "igrac_ime",
    "jersey_number": "dres",
    "is_starter": "starter",
    "minutes": "min",
    "points": "po",
    "efficiency_index": "ind",
    "free_throws_made": "1pu",
    "free_throws_attempted": "1pp",
    "free_throw_percentage": "1p%",
    "two_pointers_made": "2pu",
    "two_pointers_attempted": "2pp",
    "two_point_percentage": "2p%",
    "three_pointers_made": "3pu",
    "three_pointers_attempted": "3pp",
    "three_point_percentage": "3p%",
    "field_goals_made": "23pu",
    "field_goals_attempted": "23pp",
    "field_goal_percentage": "23p%",
    "offensive_rebounds": "skn",
    "defensive_rebounds": "sko",
    "steals": "os",
    "turnovers": "iz",
    "assists": "as",
    "blocks": "bl",
    "blocks_received": "bln",
    "fouls_committed": "lg",
    "fouls_drawn": "lgn",
}

# The parser removes the home (d_) and away (g_) prefixes.
TEAM_BOX_SCORE_ALIASES = {
    "name": "naziv",
    "score": "rez",
    "first_quarter_points": "1c",
    "second_quarter_points": "2c",
    "third_quarter_points": "3c",
    "fourth_quarter_points": "4c",
    "overtime_points": "pr",
    "players": "igraci",
    "totals": "ukupno",
}

GAME_BOX_SCORE_ALIASES = {
    "message": "poruka",
    "first_referee": "sudija1",
    "second_referee": "sudija2",
    "third_referee": "sudija3",
    "delegate": "delegat",
    "spectators": "gledalaca",
}
