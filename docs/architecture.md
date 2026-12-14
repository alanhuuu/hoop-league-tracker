# Architecture

Courtside is split into three parts:

- The Next.js application in `apps/web` serves player, game, and landing pages.
- The independent TypeScript package in `packages/db` owns the PostgreSQL
  connection factory, Drizzle schema and SQL migrations.
- The Python package in `ingestion` fetches source data, parses and normalizes
  it, and persists it for the web application.

`ingestion.workflows` coordinates the existing fetchers and persistence functions.
It commits the schedule as one batch, each game box score independently, and
each player's season summary and game history together. Box-score refresh first
selects completed games without a stored final box score and closes that read
connection. Fetching happens before database write connections are opened.
Final box-score status and both teams' statistics commit together, so failed
fetches or writes remain eligible on the next run and saved finals are skipped.
A failed box score or player write rolls back only that item and is reported
alongside successful records; a failed schedule write rolls back the schedule
batch and raises a workflow error.
