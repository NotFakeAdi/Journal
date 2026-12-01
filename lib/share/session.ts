import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { sharePath } from "./codes";
import { endGuestSession, resolveGuestShare, type ShareRecord } from "./service";

/**
 * Guest cookie plumbing. The cookie is HTTP-only and scoped to
 * Path=/s/<publicId>, so the browser sends it only to that share's page and
 * its media (/s/<publicId>/media/<id>) — never to the owner app and never to
 * another share. `__Host-` requires Path=/, so production uses `__Secure-`.
 *
 * Owner and guest are separate: nothing here looks at the owner cookie, and
 * the owner cookie grants nothing under /s/.
 */

export const GUEST_COOKIE = process.env.NODE_ENV === "production" ? "__Secure-journal_share" : "journal_share";

export function guestCookieOptions(publicId: string, expires: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: sharePath(publicId),
    expires,
  };
}

/** Only call from a Server Action or Route Handler. */
export async function setGuestCookie(publicId: string, token: string, expires: Date): Promise<void> {
  (await cookies()).set(GUEST_COOKIE, token, guestCookieOptions(publicId, expires));
}

/** The share this request's guest cookie opens at `publicId`, or null. Re-checked on every request. */
export async function currentGuestShare(publicId: string): Promise<ShareRecord | null> {
  await connection();
  const token = (await cookies()).get(GUEST_COOKIE)?.value;
  return resolveGuestShare(publicId, token);
}

/** Ends the guest session and clears the cookie. Only call from a Server Action. */
export async function leaveGuestShare(publicId: string): Promise<void> {
  const store = await cookies();
  const token = store.get(GUEST_COOKIE)?.value;
  if (token) await endGuestSession(token);
  store.set(GUEST_COOKIE, "", { ...guestCookieOptions(publicId, new Date(0)), maxAge: 0 });
}
