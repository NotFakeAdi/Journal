import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { sha256Hex } from "./crypto";
import { fromEnvHash, getDummyHash, hashAccessCode, isScryptHash, validateAccessCode, verifyAccessCode } from "./password";
import { beginPasswordAttempt, completeSignIn, releaseAttempt } from "./rate-limit";
import { invalidateOtherSessions } from "./session";

/**
 * The owner's access code. Possession of the code is the identity; there is
 * no user table and no registration.
 *
 * Source of the scrypt hash, in order:
 *  1. env OWNER_ACCESS_CODE_HASH (rotated by changing the variable), else
 *  2. app_secrets["owner_access_code_hash"] (set with `npm run access:set -- --store`
 *     or changed from Settings → Access).
 * With neither, nobody can enter: the first code is never set from the web.
 *
 * Every function here takes plain values (network hash, trusted-device flag)
 * so it can be tested without a request; the Server Actions in ./actions.ts
 * read cookies/headers and stay thin.
 */

export const OWNER_IDENTIFIER = "owner";
export const OWNER_CODE_SECRET_KEY = "owner_access_code_hash";

export type CodeSource = "env" | "database" | "none";

function envHash(): string | null {
  const value = process.env.OWNER_ACCESS_CODE_HASH?.trim();
  return value ? fromEnvHash(value) : null;
}

async function storedHash(): Promise<string | null> {
  const [row] = await db()
    .select({ value: schema.appSecrets.value })
    .from(schema.appSecrets)
    .where(eq(schema.appSecrets.key, OWNER_CODE_SECRET_KEY))
    .limit(1);
  return row?.value ?? null;
}

/** The configured hash and where it came from. Never send the hash to a client. */
export async function loadOwnerCodeHash(): Promise<{ source: CodeSource; hash: string | null }> {
  const fromEnv = envHash();
  if (fromEnv) return { source: "env", hash: isScryptHash(fromEnv) ? fromEnv : null };
  const fromDb = await storedHash();
  if (fromDb && isScryptHash(fromDb)) return { source: "database", hash: fromDb };
  return { source: "none", hash: null };
}

/** Where the code is configured (for the entrance and Settings → Access). */
export async function ownerCodeSource(): Promise<CodeSource> {
  const { source, hash } = await loadOwnerCodeHash();
  // A malformed env value is reported as "env" so the owner fixes the variable rather than the database.
  if (source === "env") return "env";
  return hash ? source : "none";
}

/**
 * A short, non-reversible fingerprint of the current hash. Trusted-device
 * cookies are bound to it, so changing the code also retires every device
 * that was trusted under the old one.
 */
export function codeFingerprint(hash: string): string {
  return sha256Hex(`owner-code:${hash}`).slice(0, 24);
}

export async function ownerDeviceIdentifier(): Promise<string | null> {
  const { hash } = await loadOwnerCodeHash();
  return hash ? `${OWNER_IDENTIFIER}:${codeFingerprint(hash)}` : null;
}

/** Stores a new hash in app_secrets (used by the CLI and by Settings → Access). */
export async function storeOwnerCodeHash(hash: string): Promise<void> {
  if (!isScryptHash(hash)) throw new Error("Not a scrypt hash");
  await db()
    .insert(schema.appSecrets)
    .values({ key: OWNER_CODE_SECRET_KEY, value: hash })
    .onConflictDoUpdate({ target: schema.appSecrets.key, set: { value: hash } });
}

export type VerifyResult =
  | { ok: true; attemptId: string }
  | { ok: false; reason: "invalid" | "rate_limited" | "not_configured" };

/**
 * Checks an entered code, rate limited per network (5 failures / 15 min) and
 * overall (50 / 15 min, waived for a device that has entered before). On
 * success the caller creates the session and calls `completeOwnerEntry`.
 */
export async function verifyOwnerCode(input: { code: string; ipHash: string; trustedDevice: boolean }): Promise<VerifyResult> {
  const { hash } = await loadOwnerCodeHash();
  if (!hash) {
    // Same work as a real check, so "not configured" is not a timing tell either.
    await verifyAccessCode(input.code, await getDummyHash());
    return { ok: false, reason: "not_configured" };
  }
  const gate = await beginPasswordAttempt({ identifier: OWNER_IDENTIFIER, ipHash: input.ipHash, trustedDevice: input.trustedDevice });
  if (!gate.allowed) return { ok: false, reason: "rate_limited" };
  const code = typeof input.code === "string" ? input.code : "";
  const ok = code.length > 0 && (await verifyAccessCode(code, hash));
  if (!ok) return { ok: false, reason: "invalid" };
  return { ok: true, attemptId: gate.attemptId };
}

/** Marks the reserved attempt as a success and clears the failure streak. */
export async function completeOwnerEntry(attemptId: string): Promise<void> {
  await completeSignIn(attemptId, OWNER_IDENTIFIER);
}

export type ChangeCodeResult =
  | { ok: true; signedOut: number }
  | { ok: false; reason: "env" | "not_configured" | "invalid" | "rate_limited" | "weak" | "mismatch" | "same"; message?: string };

/**
 * Changes the code stored in the database. Requires the current code
 * (rate limited like the entrance), then signs out every other session.
 * When the hash comes from OWNER_ACCESS_CODE_HASH it refuses: the variable
 * must be changed instead.
 */
export async function changeOwnerCode(input: {
  currentCode: string;
  newCode: string;
  confirmCode: string;
  keepSessionId: string;
  ipHash: string;
}): Promise<ChangeCodeResult> {
  const { source, hash } = await loadOwnerCodeHash();
  if (source === "env") return { ok: false, reason: "env" };
  if (!hash) return { ok: false, reason: "not_configured" };

  const weak = validateAccessCode(input.newCode);
  if (weak) return { ok: false, reason: "weak", message: weak };
  if (input.newCode.trim() !== input.confirmCode.trim()) return { ok: false, reason: "mismatch" };

  // The owner is signed in, so the overall limit is waived; the per-network limit still applies.
  const gate = await beginPasswordAttempt({ identifier: OWNER_IDENTIFIER, ipHash: input.ipHash, trustedDevice: true });
  if (!gate.allowed) return { ok: false, reason: "rate_limited" };
  if (!(await verifyAccessCode(input.currentCode ?? "", hash))) return { ok: false, reason: "invalid" };
  await releaseAttempt(gate.attemptId);

  if (await verifyAccessCode(input.newCode, hash)) return { ok: false, reason: "same" };

  await storeOwnerCodeHash(await hashAccessCode(input.newCode));
  const signedOut = await invalidateOtherSessions(input.keepSessionId);
  return { ok: true, signedOut };
}
