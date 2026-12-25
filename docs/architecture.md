# Architecture

Courtside is split into three parts:

- The Next.js application in `apps/web` serves player, game, and landing pages.
- The independent TypeScript package in `packages/db` owns the PostgreSQL
  connection factory, Drizzle schema and SQL migrations.
- The Python package in `ingestion` fetches source data, parses and normalizes
  it, and persists it for the web application.

`ingestion.workflows` coordinates the existing fetchers and persistence functions.
It commits the schedule as one batch, each game box score independently, and
each KSS season summary independently. DScore supplies individual game
performances; KSS supplies only published season summaries. Box-score refresh
selects completed games missing final team data or player rosters, then closes
that read connection. Fetching happens before database write connections are opened.
Final box-score status, both teams' statistics and all player performances commit
together, so failed fetches or writes remain eligible on the next run. Finals are skipped only when
both team payloads and performances for both schedule team IDs are present.
A failed box score or player write rolls back only that item and is reported
alongside successful records; a failed schedule write rolls back the schedule
batch and raises a workflow error.

One `player_game_stats` table serves the game card and player game history. It is
keyed by player, competition season and DScore contest ID, and stores the source
player name and schedule team ID/name represented in that game. It has no
dependency on a KSS season row. KSS game references remain on the schedule.
Validated DScore performances are upserted by player, competition season and
contest ID. New rows are inserted and changed rows are updated in place;
unchanged or omitted rows stay untouched. Players are excluded from team JSONB.

This source switch updates the initial schema for a fresh database. It does not
migrate existing KSS performance rows or provide a force-refresh mode. Live
polling and in-progress box-score ingestion remain outside this change.
