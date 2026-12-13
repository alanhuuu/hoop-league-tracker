# Architecture

Courtside is split into three parts:

- The Next.js application in `apps/web` serves player, game, and landing pages.
- The independent TypeScript package in `packages/db` owns the PostgreSQL
  connection factory, Drizzle schema and SQL migrations.
- The Python package in `ingestion` fetches source data, parses and normalizes
  it, and persists it for the web application.

`ingestion.workflows` coordinates the existing fetchers and persistence functions.
It commits the schedule as one batch, each game box score independently, and
each player's season summary and game history together. Fetching happens before
database connections are opened. A failed box score or player write rolls back
only that item and is reported alongside successful records; a failed schedule
write rolls back the schedule batch and raises a workflow error.
