import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

// Never crash the server at import time when the DB env var is missing —
// that turns a missing configuration into an endless boot/crash loop and a
// failed health check. Instead: start anyway (pg's Pool connects lazily, only
// on first query), warn loudly, and let the existing try/catch handlers in
// the API routes/pages surface a clean "database not configured" state.
if (!databaseUrl) {
  console.warn(
    "[db] DATABASE_URL is not set — the server will run, but history/database " +
      "features will fail until it is configured (host environment variable)."
  );
}

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    // Dummy target when unconfigured: unreachable on purpose, never connected
    // to until a query runs (pools are lazy), so queries fail fast and are
    // handled by route-level error paths instead of crashing boot.
    connectionString: databaseUrl ?? "postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured",
    connectionTimeoutMillis: 5_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
