import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

declare global {
  // Reuse the pool across hot reloads in development.
  var __journalPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and configure it.");
  }
  return new Pool({
    connectionString,
    // Serverless functions should hold few connections; use a pooled URL (e.g. Neon "-pooler") in production.
    max: process.env.NODE_ENV === "production" ? 5 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
}

let instance: Database | undefined;

export function db(): Database {
  if (instance) return instance;
  const pool = globalThis.__journalPool ?? createPool();
  if (process.env.NODE_ENV !== "production") globalThis.__journalPool = pool;
  instance = drizzle(pool, { schema, casing: "snake_case" });
  return instance;
}

export { schema };
