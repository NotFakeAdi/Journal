/**
 * Owner access against a real PostgreSQL database (journal_test): code →
 * session, wrong code → rejected and rate limited, trusted device and the
 * overall limit, code change → other sessions end, env-var source.
 * Tests the lower-level functions; the Server Actions only add cookies.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

const suffix = () => randomBytes(6).toString("hex");
const CODE = "correct horse battery";

describe.skipIf(!TEST_URL)("owner access (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let access: typeof import("@/lib/auth/access-code");
  let session: typeof import("@/lib/auth/session");
  let password: typeof import("@/lib/auth/password");
  let orm: typeof import("drizzle-orm");
  let previousSecret: string | null = null;
  const envBefore = process.env.OWNER_ACCESS_CODE_HASH;
  const ipHashes: string[] = [];
  const sessionIds: string[] = [];
  const net = () => {
    const h = `test-net-${suffix()}`;
    ipHashes.push(h);
    return h;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    delete process.env.OWNER_ACCESS_CODE_HASH;
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: TEST_URL, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();

    dbmod = await import("@/db");
    access = await import("@/lib/auth/access-code");
    session = await import("@/lib/auth/session");
    password = await import("@/lib/auth/password");
    orm = await import("drizzle-orm");

    const [row] = await dbmod.db().select().from(dbmod.schema.appSecrets).where(orm.eq(dbmod.schema.appSecrets.key, access.OWNER_CODE_SECRET_KEY));
    previousSecret = row?.value ?? null;
  });

  beforeEach(async () => {
    delete process.env.OWNER_ACCESS_CODE_HASH;
    await access.storeOwnerCodeHash(await password.hashAccessCode(CODE));
  });

  afterAll(async () => {
    const { inArray, eq } = orm;
    if (ipHashes.length) await dbmod.db().delete(dbmod.schema.accessAttempts).where(inArray(dbmod.schema.accessAttempts.ipHash, ipHashes));
    if (sessionIds.length) await dbmod.db().delete(dbmod.schema.ownerSessions).where(inArray(dbmod.schema.ownerSessions.id, sessionIds));
    if (previousSecret) await access.storeOwnerCodeHash(previousSecret);
    else await dbmod.db().delete(dbmod.schema.appSecrets).where(eq(dbmod.schema.appSecrets.key, access.OWNER_CODE_SECRET_KEY));
    if (envBefore === undefined) delete process.env.OWNER_ACCESS_CODE_HASH;
    else process.env.OWNER_ACCESS_CODE_HASH = envBefore;
    await globalThis.__journalPool?.end();
  });

  async function newSession() {
    const s = await session.createOwnerSession({ userAgent: "vitest", ipHash: "test" });
    sessionIds.push(s.sessionId);
    return s;
  }

  it("stores only a scrypt hash, never the code", async () => {
    const { source, hash } = await access.loadOwnerCodeHash();
    expect(source).toBe("database");
    expect(hash).toMatch(/^scrypt\$/);
    expect(hash).not.toContain(CODE);
  });

  it("the correct code opens a session", async () => {
    const result = await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await access.completeOwnerEntry(result.attemptId);
    const s = await newSession();
    expect(s.sessionId).not.toBe(s.token);
    const valid = await session.validateSessionToken(s.token);
    expect(valid?.user.role).toBe("owner");
    expect(valid?.session.id).toBe(s.sessionId);
    expect(await session.validateSessionToken(s.token + "x")).toBeNull();
  });

  it("a wrong code is rejected, and rate limited after 5 failures from one network", async () => {
    const ip = net();
    for (let i = 0; i < 5; i++) {
      const r = await access.verifyOwnerCode({ code: `wrong code ${i}`, ipHash: ip, trustedDevice: false });
      expect(r).toEqual({ ok: false, reason: "invalid" });
    }
    // Even the correct code is refused while the network is locked out.
    expect(await access.verifyOwnerCode({ code: CODE, ipHash: ip, trustedDevice: false })).toEqual({ ok: false, reason: "rate_limited" });
    // Another network is unaffected.
    const other = await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false });
    expect(other.ok).toBe(true);
    if (other.ok) await access.completeOwnerEntry(other.attemptId);
  });

  it("the overall limit (50) applies across networks unless the device is trusted", async () => {
    const rows = Array.from({ length: 50 }, () => ({ identifier: access.OWNER_IDENTIFIER, ipHash: net(), success: false }));
    await dbmod.db().insert(dbmod.schema.accessAttempts).values(rows);
    expect(await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false })).toEqual({ ok: false, reason: "rate_limited" });
    const trusted = await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: true });
    expect(trusted.ok).toBe(true);
    // A successful entry clears the failure streak.
    if (trusted.ok) await access.completeOwnerEntry(trusted.attemptId);
    const after = await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false });
    expect(after.ok).toBe(true);
    if (after.ok) await access.completeOwnerEntry(after.attemptId);
  });

  it("changing the code requires the current one and signs out every other session", async () => {
    const a = await newSession();
    const b = await newSession();
    const ip = net();

    expect(await access.changeOwnerCode({ currentCode: "not the code", newCode: "a brand new code", confirmCode: "a brand new code", keepSessionId: a.sessionId, ipHash: ip })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect((await access.changeOwnerCode({ currentCode: CODE, newCode: "short", confirmCode: "short", keepSessionId: a.sessionId, ipHash: ip })).ok).toBe(false);
    expect(await access.changeOwnerCode({ currentCode: CODE, newCode: "a brand new code", confirmCode: "a different code", keepSessionId: a.sessionId, ipHash: ip })).toEqual({
      ok: false,
      reason: "mismatch",
    });

    const changed = await access.changeOwnerCode({ currentCode: CODE, newCode: "a brand new code", confirmCode: "a brand new code", keepSessionId: a.sessionId, ipHash: ip });
    expect(changed.ok).toBe(true);
    if (changed.ok) expect(changed.signedOut).toBeGreaterThanOrEqual(1);

    expect(await session.validateSessionToken(a.token)).not.toBeNull();
    expect(await session.validateSessionToken(b.token)).toBeNull();

    expect((await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false })).ok).toBe(false);
    const fresh = await access.verifyOwnerCode({ code: "a brand new code", ipHash: net(), trustedDevice: false });
    expect(fresh.ok).toBe(true);
    if (fresh.ok) await access.completeOwnerEntry(fresh.attemptId);
  });

  it("changing the code is rate limited per network", async () => {
    const a = await newSession();
    const ip = net();
    for (let i = 0; i < 5; i++) {
      const r = await access.changeOwnerCode({ currentCode: `nope ${i}`, newCode: "another new code", confirmCode: "another new code", keepSessionId: a.sessionId, ipHash: ip });
      expect(r).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await access.changeOwnerCode({ currentCode: CODE, newCode: "another new code", confirmCode: "another new code", keepSessionId: a.sessionId, ipHash: ip })).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  it("a code from OWNER_ACCESS_CODE_HASH wins and cannot be changed from the app", async () => {
    const envCode = "code from the environment";
    process.env.OWNER_ACCESS_CODE_HASH = password.toEnvHash(await password.hashAccessCode(envCode));
    try {
      expect(await access.ownerCodeSource()).toBe("env");
      const ok = await access.verifyOwnerCode({ code: envCode, ipHash: net(), trustedDevice: false });
      expect(ok.ok).toBe(true);
      if (ok.ok) await access.completeOwnerEntry(ok.attemptId);
      expect((await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: false })).ok).toBe(false);
      const a = await newSession();
      expect(await access.changeOwnerCode({ currentCode: envCode, newCode: "a brand new code", confirmCode: "a brand new code", keepSessionId: a.sessionId, ipHash: net() })).toEqual({
        ok: false,
        reason: "env",
      });
    } finally {
      delete process.env.OWNER_ACCESS_CODE_HASH;
    }
  });

  it("with no code configured nobody can enter", async () => {
    await dbmod.db().delete(dbmod.schema.appSecrets).where(orm.eq(dbmod.schema.appSecrets.key, access.OWNER_CODE_SECRET_KEY));
    expect(await access.ownerCodeSource()).toBe("none");
    expect(await access.verifyOwnerCode({ code: CODE, ipHash: net(), trustedDevice: true })).toEqual({ ok: false, reason: "not_configured" });
  });

  it("revoking one session leaves the current one", async () => {
    const a = await newSession();
    const b = await newSession();
    expect(await session.revokeOwnerSession(a.sessionId, a.sessionId)).toBe(false);
    expect(await session.revokeOwnerSession(b.sessionId, a.sessionId)).toBe(true);
    expect(await session.validateSessionToken(b.token)).toBeNull();
    expect(await session.validateSessionToken(a.token)).not.toBeNull();
    const listed = await session.listOwnerSessions();
    expect(listed.some((s) => s.id === a.sessionId)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(a.token);
  });
});
