/** Pure helpers of the owner entrance. */
import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/auth/next-path";
import { fromEnvHash, hashAccessCode, isScryptHash, toEnvHash, validateAccessCode, verifyAccessCode } from "@/lib/auth/password";
import { describeUserAgent } from "@/lib/auth/user-agent";

describe("safeNextPath", () => {
  it("keeps same-origin relative paths with query and hash", () => {
    expect(safeNextPath("/trades?asset=forex#top")).toBe("/trades?asset=forex#top");
    expect(safeNextPath("/forex/trades/abc")).toBe("/forex/trades/abc");
  });
  it("rejects anything that could leave the origin", () => {
    for (const bad of ["//evil.test", "/\\evil.test", "https://evil.test/", "javascript:alert(1)", "evil.test", "/\tevil", "/ok\nSet-Cookie:x", "", " ", "\\\\evil", "/.//evil.test", "/..//evil.test", "/a/..//evil.test", "/%2e%2e//evil.test", "/././/evil.test"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath(["/trades"])).toBe("/");
  });
  it("never bounces to the entrance or a guest page", () => {
    expect(safeNextPath("/enter")).toBe("/");
    expect(safeNextPath("/enter?next=/x")).toBe("/");
    expect(safeNextPath("/s/abcdefghijklmnopqrstuv")).toBe("/");
  });
  it("normalises dot segments instead of trusting them", () => {
    expect(safeNextPath("/a/../trades")).toBe("/trades");
    expect(safeNextPath("/./enter")).toBe("/");
  });
});

describe("access codes", () => {
  it("requires at least 8 characters after trimming", () => {
    expect(validateAccessCode("short")).toMatch(/8/);
    expect(validateAccessCode("   1234567   ")).toMatch(/8/);
    expect(validateAccessCode("aaaaaaaaaa")).toMatch(/repeated/);
    expect(validateAccessCode("correct horse")).toBeNull();
    expect(validateAccessCode("x".repeat(300))).toMatch(/256/);
  });

  it("hashes with scrypt and verifies ignoring surrounding whitespace", async () => {
    const hash = await hashAccessCode("battery staple");
    expect(isScryptHash(hash)).toBe(true);
    expect(hash).not.toContain("battery");
    expect(await verifyAccessCode(" battery staple\n", hash)).toBe(true);
    expect(await verifyAccessCode("battery  staple", hash)).toBe(false);
  });

  it("round-trips the dollar-free env form", async () => {
    const hash = await hashAccessCode("battery staple");
    const env = toEnvHash(hash);
    expect(env).not.toContain("$");
    expect(fromEnvHash(env)).toBe(hash);
    expect(fromEnvHash(hash)).toBe(hash);
  });
});

describe("describeUserAgent", () => {
  it("summarises without echoing the string", () => {
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")).toBe("Chrome on Windows");
    expect(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1")).toBe("Safari on iOS");
    expect(describeUserAgent(null)).toBe("Unknown browser");
  });
});
