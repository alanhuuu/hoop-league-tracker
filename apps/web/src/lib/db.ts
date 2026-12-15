import "server-only";

import { createDb, type Database } from "@courtside/db";

const globalForDb = globalThis as typeof globalThis & { courtsideDb?: Database };

export function getDb(): Database {
  if (!globalForDb.courtsideDb) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is not set.");
    }

    // Reuse the connection pool across requests and development hot reloads.
    globalForDb.courtsideDb = createDb(databaseUrl);
  }

  return globalForDb.courtsideDb;
}
