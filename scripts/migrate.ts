/**
 * Applies SQL migrations from ./drizzle to DATABASE_URL.
 * Safe to run repeatedly (already-applied migrations are skipped).
 *
 *   npm run db:migrate
 */
import { requireEnv } from "./_env";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

async function main() {
  const pool = new Pool({ connectionString: requireEnv("DATABASE_URL"), max: 1 });
  const db = drizzle(pool);
  console.log("Applying migrations …");
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Database is up to date.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
