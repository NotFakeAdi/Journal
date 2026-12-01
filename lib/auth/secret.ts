import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../../db/schema";

/**
 * Makes sure AUTH_SECRET is available to the server.
 *
 *  - If AUTH_SECRET is set in the environment (32+ characters) it is used.
 *  - Otherwise a 384-bit random secret is generated once, stored in the
 *    `app_secrets` table, and loaded into `process.env.AUTH_SECRET` when a
 *    server instance starts (see instrumentation.ts). Concurrent first starts
 *    agree on one value (insert … on conflict do nothing, then read back).
 *
 * AUTH_SECRET keys the hashes of client network addresses, trusted-device
 * cookies and local upload signatures. Keeping it in an env var is slightly
 * stronger (it stays outside the database); the database fallback means a
 * fresh deployment works without a manual secret step.
 */
export async function ensureAuthSecret(db: NodePgDatabase<typeof schema>): Promise<"env" | "database"> {
  const fromEnv = process.env.AUTH_SECRET;
  if (fromEnv && fromEnv.length >= 32) return "env";

  await db
    .insert(schema.appSecrets)
    .values({ key: "auth_secret", value: randomBytes(48).toString("base64url") })
    .onConflictDoNothing();
  const [row] = await db
    .select({ value: schema.appSecrets.value })
    .from(schema.appSecrets)
    .where(eq(schema.appSecrets.key, "auth_secret"))
    .limit(1);
  if (!row?.value || row.value.length < 32) throw new Error("Could not load or create the auth secret.");
  process.env.AUTH_SECRET = row.value;
  return "database";
}

