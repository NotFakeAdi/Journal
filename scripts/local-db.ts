/**
 * Runs a real PostgreSQL server locally (no Docker or system install needed)
 * using the `embedded-postgres` binaries. Data lives outside the project
 * folder (default ~/.journal-data/postgres) so cloud-synced folders such as
 * OneDrive never touch live database files.
 *
 *   npm run db:start      # keep this terminal open while developing
 *
 * The connection string printed below is what DATABASE_URL should contain.
 */
import "./_env";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const dataRoot = process.env.LOCAL_DATA_DIR || path.join(os.homedir(), ".journal-data");
const databaseDir = path.join(dataRoot, "postgres");
const port = Number(process.env.LOCAL_PG_PORT || 54339);
const user = "journal";
const password = "journal";
const database = "journal";

async function main() {
  fs.mkdirSync(dataRoot, { recursive: true });
  const fresh = !fs.existsSync(path.join(databaseDir, "PG_VERSION"));

  const pg = new EmbeddedPostgres({
    databaseDir,
    user,
    password,
    port,
    persistent: true,
    authMethod: "scram-sha-256",
    autoRehydrateSymlinks: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: (e) => console.error("[postgres]", e),
  });

  if (fresh) {
    console.log(`Initialising new cluster in ${databaseDir} …`);
    await pg.initialise();
  }
  await pg.start();
  if (fresh) {
    await pg.createDatabase(database);
    await pg.createDatabase(`${database}_test`);
  }

  const url = `postgres://${user}:${password}@127.0.0.1:${port}/${database}`;
  console.log(`\n  PostgreSQL is running.\n  DATABASE_URL=${url}\n  (test database: ${database}_test)\n\n  Press Ctrl+C to stop.\n`);

  const stop = async () => {
    console.log("\nStopping PostgreSQL …");
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
