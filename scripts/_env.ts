/**
 * Loads environment variables for standalone scripts (Next.js loads these
 * itself for the app). Variables already set in the process always win.
 *
 *  - Default: `.env.local`, then `.env`.
 *  - `ENV_FILE=<path>` or `--env-file=<path>`: load ONLY that file (used to run seed/admin commands
 *    against production with `vercel env pull` output), and fail if it is missing.
 */
import fs from "node:fs";
import path from "node:path";

const explicit =
  process.argv.find((a) => a.startsWith("--env-file="))?.slice("--env-file=".length) || process.env.ENV_FILE;
if (explicit) {
  const full = path.resolve(process.cwd(), explicit);
  if (!fs.existsSync(full)) {
    console.error(`\n  ENV_FILE points to ${full}, which does not exist.\n`);
    process.exit(1);
  }
  process.loadEnvFile(full);
  const host = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? "").host;
    } catch {
      return "unknown";
    }
  })();
  console.log(`Using ${explicit} (database host: ${host})`);
} else {
  for (const file of [".env.local", ".env"]) {
    const full = path.resolve(process.cwd(), file);
    if (fs.existsSync(full)) process.loadEnvFile(full);
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`\n  Missing ${name}. Copy .env.example to .env.local and fill it in.\n`);
    process.exit(1);
  }
  return value;
}
