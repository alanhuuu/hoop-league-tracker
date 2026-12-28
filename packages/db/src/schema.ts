import {
  boolean,
  bigint,
  doublePrecision,
  index,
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
  "postponed",
]);

export const games = pgTable("games", {
  // Game.id and GameBoxScore.contest_id refer to the same DScore contest.
  contestId: integer("contest_id").primaryKey(),
  leagueId: integer("league_id").notNull(),
  season: text("season").notNull(),
  round: integer("round").notNull(),
  time: timestamp("time", { withTimezone: true }).notNull(),
  // Schedule team IDs; winnerId uses the same namespace.
  firstTeamId: integer("first_team_id").notNull(),
  secondTeamId: integer("second_team_id").notNull(),
  // Schedule names are available independently of box scores.
  firstTeamName: text("first_team_name"),
  secondTeamName: text("second_team_name"),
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
    totals: jsonb("totals").notNull(),
    averages: jsonb("averages").notNull(),
  },
  (table) => [primaryKey({ columns: [table.playerId, table.leagueId, table.season] })],
);

export type PlayerSeasonStats = typeof playerSeasonStats.$inferSelect;
export type NewPlayerSeasonStats = typeof playerSeasonStats.$inferInsert;

export const playerGameStats = pgTable(
  "player_game_stats",
  {
    // DScore identity and membership at the time of this game, independent of KSS summaries.
    playerId: integer("player_id").notNull(),
    playerName: text("player_name").notNull(),
    teamId: integer("team_id").notNull(),
    teamName: text("team_name").notNull(),
    leagueId: integer("league_id").notNull(),
    season: text("season").notNull(),
    contestId: integer("contest_id").notNull(),
    matchup: text("matchup").notNull(),
    minutes: integer("minutes").notNull(),
    points: integer("points").notNull(),
    efficiencyIndex: integer("efficiency_index").notNull(),
    freeThrowsMade: integer("free_throws_made").notNull(),
    freeThrowsAttempted: integer("free_throws_attempted").notNull(),
    freeThrowPercentage: doublePrecision("free_throw_percentage").notNull(),
    twoPointersMade: integer("two_pointers_made").notNull(),
    twoPointersAttempted: integer("two_pointers_attempted").notNull(),
    twoPointPercentage: doublePrecision("two_point_percentage").notNull(),
    threePointersMade: integer("three_pointers_made").notNull(),
    threePointersAttempted: integer("three_pointers_attempted").notNull(),
    threePointPercentage: doublePrecision("three_point_percentage").notNull(),
    fieldGoalsMade: integer("field_goals_made").notNull(),
    fieldGoalsAttempted: integer("field_goals_attempted").notNull(),
    fieldGoalPercentage: doublePrecision("field_goal_percentage").notNull(),
    offensiveRebounds: integer("offensive_rebounds").notNull(),
    defensiveRebounds: integer("defensive_rebounds").notNull(),
    totalRebounds: integer("total_rebounds").notNull(),
    steals: integer("steals").notNull(),
    turnovers: integer("turnovers").notNull(),
    assists: integer("assists").notNull(),
    blocks: integer("blocks").notNull(),
    blocksReceived: integer("blocks_received").notNull(),
    foulsCommitted: integer("fouls_committed").notNull(),
    foulsDrawn: integer("fouls_drawn").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.playerId, table.leagueId, table.season, table.contestId],
    }),
  ],
);

export type PlayerGameStats = typeof playerGameStats.$inferSelect;
export type NewPlayerGameStats = typeof playerGameStats.$inferInsert;

// Better Auth owns account and session lifecycle. Keep personal data independent
// of ingestion, which only updates the statistics tables above.
export const user = pgTable("auth_user", {
  id: text("id").primaryKey(),
  username: text("username").unique(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable("auth_session", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
}, (table) => [index("auth_session_user_idx").on(table.userId)]);

export const account = pgTable("auth_account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("auth_account_user_idx").on(table.userId)]);

export const verification = pgTable("auth_verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const rateLimit = pgTable("auth_rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const savedPlayers = pgTable("saved_players", {
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  playerId: integer("player_id").notNull(),
  leagueId: integer("league_id").notNull(),
  season: text("season").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.userId, table.leagueId, table.season, table.playerId] })]);
