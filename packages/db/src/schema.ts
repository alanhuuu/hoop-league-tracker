import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const gameStatus = pgEnum("game_status", [
  "completed",
  "unplayed",
  "unknown",
]);

export const games = pgTable("games", {
  // Game.id and GameBoxScore.contest_id refer to the same DScore contest.
  contestId: integer("contest_id").primaryKey(),
  round: integer("round").notNull(),
  time: timestamp("time", { withTimezone: true }).notNull(),
  // Schedule team IDs; winnerId uses the same namespace.
  firstTeamId: integer("first_team_id").notNull(),
  secondTeamId: integer("second_team_id").notNull(),
  gameStatus: gameStatus("game_status").notNull(),
  // Preserve Game.score even when the full box score is unavailable.
  score: jsonb("score"),
  winnerId: integer("winner_id"),
  kssLiveId: integer("kss_live_id"),
  geniusMatchId: integer("genius_match_id"),
  isForfeit: boolean("is_forfeit"),

  // Box-score fields stay null until a box score is available.
  message: text("message"),
  status: text("status"),
  firstReferee: text("first_referee"),
  secondReferee: text("second_referee"),
  thirdReferee: text("third_referee"),
  delegate: text("delegate"),
  spectators: integer("spectators"),
  // Nested team IDs preserve boxscore.d_id/g_id, a separate namespace from
  // firstTeamId/secondTeamId. Associate teams by contest ID and team side.
  firstTeam: jsonb("first_team"),
  secondTeam: jsonb("second_team"),
});

export type Game = typeof games.$inferSelect;
export type NewGame = typeof games.$inferInsert;

export const playerSeasonStats = pgTable(
  "player_season_stats",
  {
    playerId: integer("player_id").notNull(),
    playerName: text("player_name").notNull(),
    leagueId: integer("league_id").notNull(),
    season: text("season").notNull(),
    teamName: text("team_name").notNull(),
    gamesPlayed: integer("games_played").notNull(),
    // Nested statistics use the Pydantic model's English field names.
    games: jsonb("games").notNull(),
    totals: jsonb("totals").notNull(),
    averages: jsonb("averages").notNull(),
  },
  (table) => [primaryKey({ columns: [table.playerId, table.leagueId, table.season] })],
);

export type PlayerSeasonStats = typeof playerSeasonStats.$inferSelect;
export type NewPlayerSeasonStats = typeof playerSeasonStats.$inferInsert;
