import "server-only";
import { and, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, schema } from "@/db";
import { generateToken, sha256Hex } from "./crypto";
import { describeUserAgent } from "./user-agent";

/**
 * Trusted devices (OWASP "device cookie" pattern, revocable variant).
 *
 * After a successful code entry the browser receives a random 256-bit token.
 * Only its SHA-256 is stored in `trusted_devices`, with a label ("Chrome on
 * Windows"), the time it was last used and an expiry of 90 days that slides
 * each time the device is used to enter.
 *
 * A trusted device grants NOTHING by itself. Its only effect is that the
 * owner's per-identifier lockout (50 failures across all networks) is waived
 * for it in lib/auth/rate-limit.ts, so a stranger cannot lock the owner out.
 * The per-network limits still apply, and the code is still required.
 * proxy.ts and requireOwner/requireOwnerPage only ever look at the owner
 * session cookie.
 *
 * A token that is malformed, unknown (including the old deterministic HMAC
 * cookies), revoked or expired is simply untrusted, and the action that read
 * it clears the cookie.
 *
 * The functions that take a token are plain database functions (tested
 * without a request); the cookie helpers at the bottom are for Server
 * Actions only.
 */

const DAY = 24 * 60 * 60 * 1000;
export const DEVICE_TTL_MS = 90 * DAY;
/** lastUsedAt (and the sliding expiry) are written at most this often. */
const TOUCH_THROTTLE_MS = 60 * 60 * 1000;
/** Revoked or expired rows are kept this long for the record, then purged. */
const PURGE_AFTER_MS = 30 * DAY;

export const DEVICE_COOKIE = process.env.NODE_ENV === "production" ? "__Host-journal_device" : "journal_device";

/** generateToken(): 32 random bytes in base64url, always 43 characters. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export type TrustedDevice = { id: string; expiresAt: Date };

export type TrustedDeviceRow = {
  id: string;
  label: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  current: boolean;
};

function hashOf(token: string | null | undefined): string | null {
  return typeof token === "string" && TOKEN_SHAPE.test(token) ? sha256Hex(token) : null;
}

/** Creates a trusted device and returns the raw token, which only ever lives in the cookie. */
export async function issueTrustedDevice(meta: { userAgent?: string | null } = {}): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + DEVICE_TTL_MS);
  const [row] = await db()
    .insert(schema.trustedDevices)
    .values({ tokenHash: sha256Hex(token), label: describeUserAgent(meta.userAgent).slice(0, 100), expiresAt })
    .returning({ id: schema.trustedDevices.id });
  if (Math.random() < 0.05) await purgeOldDevices();
  return { token, id: row.id, expiresAt };
}

/**
 * Looks a token up. It is trusted only if its hash exists, is not revoked
 * and has not expired. A trusted lookup records the use (throttled) and
 * slides the expiry to 90 days from now.
 */
export async function findTrustedDevice(token: string | null | undefined, options: { touch?: boolean } = {}): Promise<TrustedDevice | null> {
  const tokenHash = hashOf(token);
  if (!tokenHash) return null;
  const d = schema.trustedDevices;
  const now = new Date();
  const [row] = await db()
    .select({ id: d.id, expiresAt: d.expiresAt, lastUsedAt: d.lastUsedAt })
    .from(d)
    .where(and(eq(d.tokenHash, tokenHash), isNull(d.revokedAt), gt(d.expiresAt, now)))
    .limit(1);
  if (!row) return null;

  if (options.touch !== false && now.getTime() - row.lastUsedAt.getTime() > TOUCH_THROTTLE_MS) {
    const expiresAt = new Date(now.getTime() + DEVICE_TTL_MS);
    await db().update(d).set({ lastUsedAt: now, expiresAt }).where(and(eq(d.id, row.id), isNull(d.revokedAt)));
    return { id: row.id, expiresAt };
  }
  return { id: row.id, expiresAt: row.expiresAt };
}

/** Active (not revoked, not expired) devices, most recently used first. Never returns hashes. */
export async function listTrustedDevices(currentToken?: string | null): Promise<TrustedDeviceRow[]> {
  const d = schema.trustedDevices;
  const currentHash = hashOf(currentToken);
  const rows = await db()
    .select({ id: d.id, tokenHash: d.tokenHash, label: d.label, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt, expiresAt: d.expiresAt })
    .from(d)
    .where(and(isNull(d.revokedAt), gt(d.expiresAt, new Date())))
    .orderBy(desc(d.lastUsedAt));
  return rows.map(({ tokenHash, ...row }) => ({ ...row, current: currentHash !== null && tokenHash === currentHash }));
}

/** Revokes one device by id; returns whether an active device was revoked. */
export async function revokeTrustedDevice(id: string): Promise<boolean> {
  const d = schema.trustedDevices;
  const rows = await db()
    .update(d)
    .set({ revokedAt: new Date() })
    .where(and(eq(d.id, id), isNull(d.revokedAt)))
    .returning({ id: d.id });
  return rows.length > 0;
}

/** Revokes the device that holds this token (for "Sign out and forget this device"). */
export async function revokeTrustedDeviceByToken(token: string | null | undefined): Promise<boolean> {
  const tokenHash = hashOf(token);
  if (!tokenHash) return false;
  const d = schema.trustedDevices;
  const rows = await db()
    .update(d)
    .set({ revokedAt: new Date() })
    .where(and(eq(d.tokenHash, tokenHash), isNull(d.revokedAt)))
    .returning({ id: d.id });
  return rows.length > 0;
}

/** Revokes every trusted device; returns how many active ones there were. */
export async function revokeAllTrustedDevices(): Promise<number> {
  const d = schema.trustedDevices;
  const now = new Date();
  // Expired rows are revoked too, so nothing is left unrevoked; only the active ones are counted.
  const rows = await db().update(d).set({ revokedAt: now }).where(isNull(d.revokedAt)).returning({ expiresAt: d.expiresAt });
  return rows.filter((r) => r.expiresAt.getTime() > now.getTime()).length;
}

export async function purgeOldDevices(): Promise<void> {
  const d = schema.trustedDevices;
  const cutoff = new Date(Date.now() - PURGE_AFTER_MS);
  await db()
    .delete(d)
    .where(or(lt(d.revokedAt, cutoff), lt(d.expiresAt, cutoff)));
}

/* ------------------------- Cookie helpers ------------------------------- */

type CookieStore = Awaited<ReturnType<typeof cookies>>;

function cookieAttributes(maxAgeSeconds: number) {
  // `__Host-` requires Secure, Path=/ and no Domain; in development the cookie has no prefix.
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: Math.max(0, Math.floor(maxAgeSeconds)),
  };
}

/** The raw device token from this request, if any. Reading is safe anywhere. */
export async function readDeviceToken(store?: CookieStore): Promise<string | null> {
  const value = (store ?? (await cookies())).get(DEVICE_COOKIE)?.value;
  return value || null;
}

/** Sets the device cookie with a max-age matching the device's expiry. Server Actions / Route Handlers only. */
export async function setDeviceCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, token, cookieAttributes((expiresAt.getTime() - Date.now()) / 1000));
}

/** Expires the device cookie with the attributes it was set with. Server Actions / Route Handlers only. */
export async function clearDeviceCookie(): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, "", cookieAttributes(0));
}

/**
 * Whether this request comes from a trusted device. An invalid, unknown,
 * revoked or expired cookie is cleared. Server Actions / Route Handlers only.
 */
export async function isTrustedDevice(): Promise<boolean> {
  const token = await readDeviceToken();
  if (!token) return false;
  if (await findTrustedDevice(token)) return true;
  await clearDeviceCookie();
  return false;
}

/** "Sign out and forget this device": revokes this browser's device and clears its cookie. */
export async function forgetThisDevice(): Promise<boolean> {
  const revoked = await revokeTrustedDeviceByToken(await readDeviceToken());
  await clearDeviceCookie();
  return revoked;
}
