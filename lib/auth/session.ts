import "server-only";
import { and, desc, eq, gt, lt, ne } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";
import { db, schema } from "@/db";
import { generateToken, hmac, sha256Hex } from "./crypto";
import { revokeAllTrustedDevices } from "./device";

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 30 * DAY;
const RENEW_THRESHOLD_MS = 15 * DAY;
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-journal_owner" : "journal_owner";

/** There is a single owner; possession of the access code is the identity. */
export type SessionUser = { id: "owner"; role: "owner" };
export const OWNER: SessionUser = { id: "owner", role: "owner" };

export type Session = {
  id: string;
  expiresAt: Date;
  createdAt: Date;
};

/**
 * Client IP as reported by the hosting platform. On Vercel `x-real-ip` /
 * `x-forwarded-for` are set by the edge and cannot be spoofed by clients.
 * Behind a different proxy, make sure it overwrites these headers.
 */
export async function clientIp(): Promise<string> {
  // Forwarding headers are client-controlled unless a proxy overwrites them (Vercel's edge does).
  // Elsewhere, set TRUST_PROXY_HEADERS=1 only behind such a proxy; otherwise every request shares one bucket.
  if (!process.env.VERCEL && process.env.TRUST_PROXY_HEADERS !== "1") return "unknown";
  const h = await headers();
  return (
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/** Network bucket for throttling: the IPv4 address, or the IPv6 /64 prefix (one subscriber's allocation). */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const [head] = ip.split("%");
  const parts = head.split("::");
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length > 1 && parts[1] ? parts[1].split(":") : [];
  const groups = parts.length > 1 ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Keyed hash of the client's network, safe to store. */
export async function clientNetworkHash(): Promise<string> {
  return hmac(networkOf(await clientIp()));
}

export function cookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

/** Creates an owner_sessions row and returns the raw token (which only ever lives in the cookie). No request needed. */
export async function createOwnerSession(meta: { userAgent?: string | null; ipHash?: string | null } = {}): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const sessionId = sha256Hex(token);
  await db()
    .insert(schema.ownerSessions)
    .values({
      id: sessionId,
      expiresAt,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      ipHash: meta.ipHash ?? null,
    });
  return { token, sessionId, expiresAt };
}

/** Sets the owner session cookie. Only call from a Server Action or Route Handler. */
export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, cookieOptions(expiresAt));
}

/** Creates a session row and sets the cookie. Only call from a Server Action or Route Handler. */
export async function createSession(): Promise<void> {
  const h = await headers();
  const { token, expiresAt } = await createOwnerSession({ userAgent: h.get("user-agent"), ipHash: await clientNetworkHash() });
  await setSessionCookie(token, expiresAt);
}

/** Validates a raw session token against owner_sessions (sliding expiry). Exported for tests. */
export async function validateSessionToken(token: string): Promise<{ session: Session; user: SessionUser } | null> {
  const sessionId = sha256Hex(token);
  const rows = await db()
    .select({
      id: schema.ownerSessions.id,
      expiresAt: schema.ownerSessions.expiresAt,
      createdAt: schema.ownerSessions.createdAt,
      lastSeenAt: schema.ownerSessions.lastSeenAt,
    })
    .from(schema.ownerSessions)
    .where(eq(schema.ownerSessions.id, sessionId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const now = Date.now();
  if (row.expiresAt.getTime() <= now) {
    await db().delete(schema.ownerSessions).where(eq(schema.ownerSessions.id, sessionId));
    return null;
  }

  // Sliding expiry: extend in the database; proxy.ts refreshes the cookie lifetime.
  const updates: Partial<{ expiresAt: Date; lastSeenAt: Date }> = {};
  if (row.expiresAt.getTime() - now < RENEW_THRESHOLD_MS) updates.expiresAt = new Date(now + SESSION_TTL_MS);
  if (now - row.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS) updates.lastSeenAt = new Date(now);
  if (Object.keys(updates).length) {
    await db().update(schema.ownerSessions).set(updates).where(eq(schema.ownerSessions.id, sessionId));
  }

  return {
    session: {
      id: row.id,
      expiresAt: updates.expiresAt ?? row.expiresAt,
      createdAt: row.createdAt,
    },
    user: OWNER,
  };
}

/**
 * Returns the owner session for this request, or null. Deduplicated per
 * request with React `cache`, so layouts, pages and actions can all call it.
 */
export const getCurrentSession = cache(async () => {
  // Session checks are inherently per-request (they read the clock and the DB).
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  return validateSessionToken(token);
});

/** Deletes this browser's session; returns whether a live session row was actually removed. */
export async function invalidateCurrentSession(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  let removed = false;
  if (token && token.length <= 100) {
    const rows = await db()
      .delete(schema.ownerSessions)
      .where(eq(schema.ownerSessions.id, sha256Hex(token)))
      .returning({ id: schema.ownerSessions.id });
    removed = rows.length > 0;
  }
  await clearSessionCookie();
  return removed;
}

/**
 * Expires the cookie with the same attributes it was set with: a `__Host-`
 * cookie is only replaced by a Set-Cookie that is also Secure with Path=/.
 */
export async function clearSessionCookie(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, "", { ...cookieOptions(new Date(0)), maxAge: 0 });
}

export async function invalidateOtherSessions(keepSessionId: string): Promise<number> {
  const deleted = await db()
    .delete(schema.ownerSessions)
    .where(ne(schema.ownerSessions.id, keepSessionId))
    .returning({ id: schema.ownerSessions.id });
  return deleted.length;
}

export async function invalidateAllSessions(): Promise<void> {
  await db().delete(schema.ownerSessions);
}

/**
 * "Sign out everywhere": ends every owner session, this one included, and
 * revokes every trusted device. No request needed; the action clears cookies.
 */
export async function endAllOwnerAccess(): Promise<{ sessions: number; devices: number }> {
  const sessions = await db().delete(schema.ownerSessions).returning({ id: schema.ownerSessions.id });
  const devices = await revokeAllTrustedDevices();
  return { sessions: sessions.length, devices };
}

export async function purgeExpiredSessions(): Promise<void> {
  await db().delete(schema.ownerSessions).where(lt(schema.ownerSessions.expiresAt, new Date()));
}

export type OwnerSessionRow = {
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  userAgent: string | null;
};

/** Active owner sessions, most recently used first (for Settings → Access). */
export async function listOwnerSessions(): Promise<OwnerSessionRow[]> {
  return db()
    .select({
      id: schema.ownerSessions.id,
      createdAt: schema.ownerSessions.createdAt,
      lastSeenAt: schema.ownerSessions.lastSeenAt,
      expiresAt: schema.ownerSessions.expiresAt,
      userAgent: schema.ownerSessions.userAgent,
    })
    .from(schema.ownerSessions)
    .where(gt(schema.ownerSessions.expiresAt, new Date()))
    .orderBy(desc(schema.ownerSessions.lastSeenAt));
}

/** Ends one session other than `currentSessionId` (the current one is ended by signing out). */
export async function revokeOwnerSession(sessionId: string, currentSessionId: string): Promise<boolean> {
  if (sessionId === currentSessionId) return false;
  const deleted = await db()
    .delete(schema.ownerSessions)
    .where(and(eq(schema.ownerSessions.id, sessionId), ne(schema.ownerSessions.id, currentSessionId)))
    .returning({ id: schema.ownerSessions.id });
  return deleted.length > 0;
}
