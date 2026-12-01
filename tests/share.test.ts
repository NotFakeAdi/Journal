/** Pure share helpers: ids, generated codes, expiry, status, paths. */
import { describe, expect, it } from "vitest";
import {
  GENERATED_CODE_LENGTH,
  generatePublicId,
  generateShareCode,
  guestSessionExpiry,
  isValidPublicId,
  resolveExpiry,
  SHARE_CODE_ALPHABET,
  SHARE_SESSION_MAX_MS,
  shareMediaPath,
  sharePath,
  shareStatus,
} from "@/lib/share/codes";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("share identifiers and codes", () => {
  it("public ids are 16 random bytes in base64url", () => {
    const ids = new Set(Array.from({ length: 200 }, generatePublicId));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(isValidPublicId(id)).toBe(true);
      expect(Buffer.from(id, "base64url")).toHaveLength(16);
    }
    expect(isValidPublicId("short")).toBe(false);
    expect(isValidPublicId("../../../../etc/passwd!!")).toBe(false);
    expect(isValidPublicId(42)).toBe(false);
  });

  it("generated codes are 10 characters from the unambiguous alphabet", () => {
    for (let i = 0; i < 100; i++) {
      const code = generateShareCode();
      expect(code).toHaveLength(GENERATED_CODE_LENGTH);
      for (const ch of code) expect(SHARE_CODE_ALPHABET).toContain(ch);
    }
    expect(SHARE_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });
});

describe("expiry", () => {
  it("resolves the presets and custom dates", () => {
    expect(resolveExpiry("none", null, NOW)).toEqual({ expiresAt: null });
    expect(resolveExpiry("1", null, NOW)).toEqual({ expiresAt: new Date("2026-12-02T12:00:00Z") });
    expect(resolveExpiry("30", null, NOW)).toEqual({ expiresAt: new Date("2026-12-31T12:00:00Z") });
    expect(resolveExpiry("custom", "2026-12-10", NOW)).toEqual({ expiresAt: new Date("2026-12-10T23:59:59.999Z") });
  });
  it("rejects missing, invalid and past custom dates", () => {
    expect(resolveExpiry("custom", null, NOW)).toHaveProperty("error");
    expect(resolveExpiry("custom", "2026-02-30", NOW)).toHaveProperty("error");
    expect(resolveExpiry("custom", "2026-11-30", NOW)).toHaveProperty("error");
  });
  it("guest sessions last at most 7 days and never beyond the share", () => {
    expect(guestSessionExpiry(null, NOW).getTime()).toBe(NOW.getTime() + SHARE_SESSION_MAX_MS);
    const soon = new Date("2026-12-02T00:00:00Z");
    expect(guestSessionExpiry(soon, NOW)).toEqual(soon);
    expect(guestSessionExpiry(new Date("2027-06-01T00:00:00Z"), NOW).getTime()).toBe(NOW.getTime() + SHARE_SESSION_MAX_MS);
  });
  it("status: revoked wins, then expired", () => {
    expect(shareStatus({ revokedAt: null, expiresAt: null }, NOW)).toBe("active");
    expect(shareStatus({ revokedAt: null, expiresAt: new Date("2026-12-01T11:59:59Z") }, NOW)).toBe("expired");
    expect(shareStatus({ revokedAt: new Date("2026-11-01T00:00:00Z"), expiresAt: null }, NOW)).toBe("revoked");
  });
});

describe("paths", () => {
  it("keeps guest media inside the cookie path", () => {
    const id = generatePublicId();
    const media = shareMediaPath(id, "0b7c7e2e-0000-4000-8000-000000000001");
    expect(media.startsWith(sharePath(id) + "/")).toBe(true);
  });
});
