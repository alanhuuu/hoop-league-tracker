CREATE TYPE "public"."game_status" AS ENUM('completed', 'unplayed', 'unknown');--> statement-breakpoint
CREATE TABLE "games" (
	"contest_id" integer PRIMARY KEY NOT NULL,
	"round" integer NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"first_team_id" integer NOT NULL,
	"second_team_id" integer NOT NULL,
	"game_status" "game_status" NOT NULL,
	"score" jsonb,
	"winner_id" integer,
	"kss_live_id" integer,
	"genius_match_id" integer,
	"is_forfeit" boolean,
	"message" text,
	"status" text,
	"first_referee" text,
	"second_referee" text,
	"third_referee" text,
	"delegate" text,
	"spectators" integer,
	"first_team" jsonb,
	"second_team" jsonb
);--> statement-breakpoint
CREATE TABLE "player_season_stats" (
	"player_id" integer NOT NULL,
	"player_name" text NOT NULL,
	"league_id" integer NOT NULL,
	"season" text NOT NULL,
	"team_name" text NOT NULL,
	"games_played" integer NOT NULL,
	"games" jsonb NOT NULL,
	"totals" jsonb NOT NULL,
	"averages" jsonb NOT NULL,
	CONSTRAINT "player_season_stats_player_id_league_id_season_pk" PRIMARY KEY("player_id","league_id","season")
);
