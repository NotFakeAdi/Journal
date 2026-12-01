import "server-only";
import { and, eq, gt, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Database-backed access-code throttling: the owner entrance (identifier
 * "owner"), "confirm your current code", and every share entrance
 * (identifier "share:<publicId>"). State lives in Postgres, so it holds
 * across serverless instances.
 *
 * Limits over a 15-minute window, counting failures only:
 *  - 5 for one identifier from one network (IP, or IPv6 /64) → stops guessing
 *  - 20 from one network across all identifiers               → stops spraying shares
 *  - 50 for one identifier across all networks, unless the
 *    request comes from a trusted device (owner only)         → stops distributed
 *    guessing without letting a stranger lock the owner out
 *
 * Race-proof: each attempt is reserved (recorded as a failure) inside a
 * transaction holding advisory locks on the identifier and network, before
 * any hashing happens. Concurrent requests therefore cannot all slip
 * past the limit. A successful attempt is then flipped to success.
 */

const WINDOW_MS = 15 * 60 * 1000;
export const LIMITS = { perPair: 5, perNetwork: 20, perIdentifier: 50 } as const;

export type AttemptGate = { allowed: true; attemptId: string } | { allowed: false };

export async function beginPasswordAttempt(input: {
  identifier: string;
  ipHash: string;
  trustedDevice: boolean;
}): Promise<AttemptGate> {
  const { identifier, ipHash, trustedDevice } = input;
  return db().transaction(async (tx) => {
    // Fixed lock order (identifier, then network) avoids deadlocks.
    await tx.execute(sql`select pg_advisory_xact_lock(1, hashtext(${identifier}))`);
    await tx.execute(sql`select pg_advisory_xact_lock(2, hashtext(${ipHash}))`);

    const since = new Date(Date.now() - WINDOW_MS);
    const a = schema.accessAttempts;
    const [counts] = await tx
      .select({
        pair: sql<number>`count(*) filter (where ${a.identifier} = ${identifier} and ${a.ipHash} = ${ipHash})::int`,
        network: sql<number>`count(*) filter (where ${a.ipHash} = ${ipHash})::int`,
        identifier: sql<number>`count(*) filter (where ${a.identifier} = ${identifier})::int`,
      })
      .from(a)
      .where(and(eq(a.success, false), gt(a.createdAt, since), or(eq(a.identifier, identifier), eq(a.ipHash, ipHash))));

    if (
      counts.pair >= LIMITS.perPair ||
      counts.network >= LIMITS.perNetwork ||
      (!trustedDevice && counts.identifier >= LIMITS.perIdentifier)
    ) {
      return { allowed: false };
    }

    const [row] = await tx.insert(a).values({ identifier, ipHash, success: false }).returning({ id: a.id });
    return { allowed: true, attemptId: row.id };
  });
}

/** Marks a reserved attempt as a successful entry and clears the failure streak for that identifier. */
export async function completeSignIn(attemptId: string, identifier: string) {
  const a = schema.accessAttempts;
  await db().update(a).set({ success: true }).where(eq(a.id, attemptId));
  await db()
    .delete(a)
    .where(and(eq(a.identifier, identifier), eq(a.success, false)));
  if (Math.random() < 0.05) {
    await db()
      .delete(a)
      .where(lt(a.createdAt, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)));
  }
}

/** Removes a reserved attempt that succeeded but is not an entry (e.g. a correct "current code"). */
export async function releaseAttempt(attemptId: string) {
  await db().delete(schema.accessAttempts).where(eq(schema.accessAttempts.id, attemptId));
}
