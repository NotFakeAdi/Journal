import { randomBytes, randomInt } from "node:crypto";

/**
 * Pure helpers for guest shares: identifiers, generated codes, expiry and
 * status. No database, no request; unit-tested in tests/share.test.ts.
 */

/** 16 random bytes, base64url → 22 characters. */
export function generatePublicId(): string {
  return randomBytes(16).toString("base64url");
}

export function isValidPublicId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
}

/** No 0/O, 1/I/L: easy to read aloud and type. 31 symbols ≈ 4.95 bits each. */
export const SHARE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const GENERATED_CODE_LENGTH = 10;

export function generateShareCode(length = GENERATED_CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i++) out += SHARE_CODE_ALPHABET[randomInt(SHARE_CODE_ALPHABET.length)];
  return out;
}

export const SHARE_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;

export type ExpiryChoice = "none" | "1" | "7" | "30" | "custom";

/**
 * When a new share expires. A custom date means the end of that day (UTC).
 * Returns an error for a custom date that is missing, malformed or not in
 * the future.
 */
export function resolveExpiry(choice: ExpiryChoice, customDate: string | null | undefined, now = new Date()): { expiresAt: Date | null } | { error: string } {
  if (choice === "none") return { expiresAt: null };
  if (choice === "custom") {
    if (!customDate || !/^\d{4}-\d{2}-\d{2}$/.test(customDate)) return { error: "Pick an expiry date." };
    const end = new Date(`${customDate}T23:59:59.999Z`);
    if (Number.isNaN(end.getTime()) || end.toISOString().slice(0, 10) !== customDate) return { error: "Pick a valid expiry date." };
    if (end.getTime() <= now.getTime()) return { error: "The expiry date must be in the future." };
    return { expiresAt: end };
  }
  const days = Number(choice);
  return { expiresAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000) };
}

/** A guest session lasts at most 7 days and never beyond the share's own expiry. */
export function guestSessionExpiry(shareExpiresAt: Date | null, now = new Date()): Date {
  const max = now.getTime() + SHARE_SESSION_MAX_MS;
  return new Date(shareExpiresAt ? Math.min(max, shareExpiresAt.getTime()) : max);
}

export type ShareStatus = "active" | "expired" | "revoked";

export function shareStatus(share: { revokedAt: Date | null; expiresAt: Date | null }, now = new Date()): ShareStatus {
  if (share.revokedAt) return "revoked";
  if (share.expiresAt && share.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

/** Path the guest cookie is scoped to, so it is only ever sent to that one share. */
export function sharePath(publicId: string): string {
  return `/s/${publicId}`;
}

/** URL a guest loads one of the share's screenshots from (inside the cookie's path). */
export function shareMediaPath(publicId: string, mediaId: string): string {
  return `/s/${publicId}/media/${mediaId}`;
}
