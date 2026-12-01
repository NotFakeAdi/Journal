import "server-only";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { hmac } from "./crypto";

/**
 * Trusted-device cookie (OWASP "device cookie" pattern). After a successful
 * entry the browser receives an HMAC bound to the identifier, which for the
 * owner includes a fingerprint of the current access-code hash (see
 * ownerDeviceIdentifier), so changing the code retires every trusted device.
 * Devices that carry it are exempt from the overall lockout, so a stranger who
 * keeps entering wrong codes cannot lock the owner out. They remain subject
 * to the per-network limits.
 */

const COOKIE = process.env.NODE_ENV === "production" ? "__Host-journal_device" : "journal_device";
const YEAR_S = 365 * 24 * 60 * 60;

function tokenFor(identifier: string) {
  return hmac(`trusted-device:${identifier}`);
}

export async function isTrustedDevice(identifier: string): Promise<boolean> {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value || value.length > 100) return false;
  const expected = Buffer.from(tokenFor(identifier));
  const given = Buffer.from(value);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Only call from a Server Action or Route Handler. */
export async function trustThisDevice(identifier: string) {
  (await cookies()).set(COOKIE, tokenFor(identifier), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: YEAR_S,
  });
}
