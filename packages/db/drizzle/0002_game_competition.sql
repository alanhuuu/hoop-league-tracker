ALTER TABLE "games" ADD COLUMN "league_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "season" text;--> statement-breakpoint
-- Existing schedules were ingested only from league 290, season 2026-27.
UPDATE "games" SET "league_id" = 290, "season" = '2026-27';--> statement-breakpoint
ALTER TABLE "games" ALTER COLUMN "league_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ALTER COLUMN "season" SET NOT NULL;
