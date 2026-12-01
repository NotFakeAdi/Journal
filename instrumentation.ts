/**
 * Runs once when a server instance starts (production only).
 *  1. Makes sure AUTH_SECRET is available: from the environment, or a
 *     server-generated secret stored in the database (lib/auth/secret.ts).
 *  2. Validates the environment so a missing or invalid setting fails loudly
 *     at boot instead of at the first sign-in or upload.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32) {
    const [{ Pool }, { drizzle }, schema, { ensureAuthSecret }] = await Promise.all([
      import("pg"),
      import("drizzle-orm/node-postgres"),
      import("./db/schema"),
      import("./lib/auth/secret"),
    ]);
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await ensureAuthSecret(drizzle(pool, { schema }));
    } finally {
      await pool.end();
    }
  }

  const { env } = await import("./lib/env");
  env();
}
