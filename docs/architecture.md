# Architecture

Courtside is split into three parts:

- The Next.js application in `apps/web` serves player, game, and landing pages.
- The independent TypeScript package in `packages/db` owns the PostgreSQL
  connection factory, Drizzle schema and SQL migrations.
- The Python package in `ingestion` will fetch source data, parse and normalize
  it, and persist it for the web application.

The initial repository only establishes these boundaries. Database models,
source adapters, parsers, and synchronization behavior still need to be
implemented.
