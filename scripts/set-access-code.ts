/**
 * Sets the owner access code.
 *
 *   npm run access:set                         prompt (hidden), print OWNER_ACCESS_CODE_HASH=…
 *   npm run access:set -- --store              prompt, store the hash in the database (app_secrets)
 *                                              and sign out every existing owner session
 *   npm run access:set -- --store --keep-sessions
 *   echo "my passphrase" | npm run access:set -- --code-from-stdin [--store]
 *   --env-file=<path>                          use that env file (e.g. `vercel env pull` output)
 *
 * The code itself is never printed or logged. The env-var form of the hash
 * uses "." separators so .env loaders do not expand its "$" characters.
 */
import "./_env";
import readline from "node:readline";
import { Writable } from "node:stream";
import { hashAccessCode, toEnvHash, validateAccessCode, verifyAccessCode } from "../lib/auth/password";

const args = new Set(process.argv.slice(2).filter((a) => !a.startsWith("--env-file=")));
const STORE = args.has("--store");
const KEEP_SESSIONS = args.has("--keep-sessions");
const FROM_STDIN = args.has("--code-from-stdin");
const known = new Set(["--store", "--keep-sessions", "--code-from-stdin", "--help", "-h"]);

function fail(message: string): never {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

if (args.has("--help") || args.has("-h")) {
  console.log("Usage: npm run access:set -- [--store] [--keep-sessions] [--code-from-stdin] [--env-file=<path>]");
  process.exit(0);
}
for (const a of args) if (!known.has(a)) fail(`Unknown option ${a}. Use --help.`);

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  // First line only; surrounding whitespace is ignored when codes are checked anyway.
  return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0] ?? "";
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const output = new Writable({
      write(chunk, _enc, cb) {
        if (!muted) process.stdout.write(chunk);
        cb();
      },
    });
    const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
    process.stdout.write(question);
    muted = true;
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function readCode(): Promise<string> {
  if (FROM_STDIN) return readStdin();
  if (!process.stdin.isTTY) fail("No terminal to prompt in. Pipe the code with --code-from-stdin.");
  const code = await promptHidden("New access code (input hidden): ");
  const problem = validateAccessCode(code);
  if (problem) fail(problem);
  const again = await promptHidden("Repeat it: ");
  if (again.trim() !== code.trim()) fail("The two entries do not match. Nothing was changed.");
  return code;
}

async function main() {
  const code = await readCode();
  const problem = validateAccessCode(code);
  if (problem) fail(problem);

  const hash = await hashAccessCode(code);
  if (!(await verifyAccessCode(code, hash))) fail("Self-check failed; nothing was changed.");

  if (!STORE) {
    console.log("\nSet this environment variable (it takes precedence over a code stored in the database):\n");
    console.log(`OWNER_ACCESS_CODE_HASH=${toEnvHash(hash)}\n`);
    console.log("Changing it does not end existing sessions; use Settings → Access → Sign out everywhere afterwards.");
    return;
  }

  if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set (copy .env.example to .env.local).");
  const [{ Pool }, { drizzle }, schema] = await Promise.all([import("pg"), import("drizzle-orm/node-postgres"), import("../db/schema")]);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const db = drizzle(pool, { schema });
    await db
      .insert(schema.appSecrets)
      .values({ key: "owner_access_code_hash", value: hash })
      .onConflictDoUpdate({ target: schema.appSecrets.key, set: { value: hash } });
    console.log("\nAccess code stored in the database.");
    if (!KEEP_SESSIONS) {
      const ended = await db.delete(schema.ownerSessions).returning({ id: schema.ownerSessions.id });
      console.log(`Signed out ${ended.length} existing session(s).`);
    }
    if (process.env.OWNER_ACCESS_CODE_HASH) {
      console.log("\nNote: OWNER_ACCESS_CODE_HASH is set in this environment and takes precedence over the stored code. Remove it to use the stored one.");
    }
    console.log("");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Failed.");
  process.exit(1);
});
