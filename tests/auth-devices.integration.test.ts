/**
 * Trusted devices against a real PostgreSQL database (journal_test): random
 * per-device tokens stored only as SHA-256, lookup rules (unknown, malformed,
 * expired, revoked), revocation, and proof that the device cookie alone never
 * grants access (requireOwner and proxy.ts only look at the owner session).
 *
 * Tests the lib functions. `next/headers` is replaced by an in-memory cookie
 * jar only for the cookie-level checks (requireOwner, isTrustedDevice).
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Jar = Map<string, string>;
const jar: { cookies: Jar; sets: Array<{ name: string; value: string; options?: Record<string, unknown> }> } = { cookies: new Map(), sets: [] };

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.cookies.has(name) ? { name, value: jar.cookies.get(name)! } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      jar.sets.push({ name, value, options });
      if (value) jar.cookies.set(name, value);
      else jar.cookies.delete(name);
    },
  }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  // getCurrentSession awaits connection(), which needs a request scope.
  connection: async () => {},
}));

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

const suffix = () => randomBytes(6).toString("hex");
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const CODE = "correct horse battery";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

describe.skipIf(!TEST_URL)("trusted devices (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let access: typeof import("@/lib/auth/access-code");
  let session: typeof import("@/lib/auth/session");
  let device: typeof import("@/lib/auth/device");
  let password: typeof import("@/lib/auth/password");
  let rateLimit: typeof import("@/lib/auth/rate-limit");
  let orm: typeof import("drizzle-orm");
  let previousSecret: string | null = null;
  const envBefore = process.env.OWNER_ACCESS_CODE_HASH;
  const ipHashes: string[] = [];
  const net = () => {
    const h = `test-dev-net-${suffix()}`;
    ipHashes.push(h);
    return h;
  };

  async function deviceRow(id: string) {
    const [row] = await dbmod.db().select().from(dbmod.schema.trustedDevices).where(orm.eq(dbmod.schema.trustedDevices.id, id));
    return row;
  }

  /** A full successful entry, as the Server Action does it minus the cookies. */
  async function enter(deviceToken: string | null = null) {
    const result = await access.enterOwner({ code: CODE, ipHash: net(), userAgent: CHROME, deviceToken });
    if (!result.ok) throw new Error(`entry failed: ${result.reason}`);
    return result;
  }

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
    device = await import("@/lib/auth/device");
    password = await import("@/lib/auth/password");
    rateLimit = await import("@/lib/auth/rate-limit");
    orm = await import("drizzle-orm");

    const [row] = await dbmod.db().select().from(dbmod.schema.appSecrets).where(orm.eq(dbmod.schema.appSecrets.key, access.OWNER_CODE_SECRET_KEY));
    previousSecret = row?.value ?? null;
  });

  beforeEach(async () => {
    delete process.env.OWNER_ACCESS_CODE_HASH;
    await access.storeOwnerCodeHash(await password.hashAccessCode(CODE));
    // journal_test is shared with other files run one at a time; this suite owns these two tables while it runs.
    await dbmod.db().delete(dbmod.schema.trustedDevices);
    await dbmod.db().delete(dbmod.schema.ownerSessions);
    await dbmod.db().delete(dbmod.schema.accessAttempts).where(orm.eq(dbmod.schema.accessAttempts.identifier, access.OWNER_IDENTIFIER));
    jar.cookies.clear();
    jar.sets.length = 0;
  });

  afterAll(async () => {
    const { inArray, eq } = orm;
    await dbmod.db().delete(dbmod.schema.trustedDevices);
    await dbmod.db().delete(dbmod.schema.ownerSessions);
    if (ipHashes.length) await dbmod.db().delete(dbmod.schema.accessAttempts).where(inArray(dbmod.schema.accessAttempts.ipHash, ipHashes));
    if (previousSecret) await access.storeOwnerCodeHash(previousSecret);
    else await dbmod.db().delete(dbmod.schema.appSecrets).where(eq(dbmod.schema.appSecrets.key, access.OWNER_CODE_SECRET_KEY));
    if (envBefore === undefined) delete process.env.OWNER_ACCESS_CODE_HASH;
    else process.env.OWNER_ACCESS_CODE_HASH = envBefore;
    await globalThis.__journalPool?.end();
  });

  it("a normal entry issues a random device token and stores only its hash", async () => {
    const result = await enter();
    expect(result.device.issued).toBe(true);
    expect(result.device.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const row = await deviceRow(result.device.id);
    expect(row.tokenHash).toBe(sha256(result.device.token));
    expect(row.label).toBe("Chrome on Windows");
    expect(row.revokedAt).toBeNull();
    const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThanOrEqual(90);

    const all = await dbmod.db().select().from(dbmod.schema.trustedDevices);
    expect(JSON.stringify(all)).not.toContain(result.device.token);
    const listed = await device.listTrustedDevices(result.device.token);
    expect(listed).toHaveLength(1);
    expect(listed[0].current).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(row.tokenHash);

    // A second entry from the same trusted device keeps its token and adds no row.
    const again = await enter(result.device.token);
    expect(again.device).toMatchObject({ issued: false, id: result.device.id, token: result.device.token });
    expect(await dbmod.db().select().from(dbmod.schema.trustedDevices)).toHaveLength(1);
  });

  it("two devices get different tokens", async () => {
    const a = await enter();
    const b = await enter();
    expect(a.device.token).not.toBe(b.device.token);
    expect(a.device.id).not.toBe(b.device.id);
    expect((await device.findTrustedDevice(a.device.token))?.id).toBe(a.device.id);
    expect((await device.findTrustedDevice(b.device.token))?.id).toBe(b.device.id);
  });

  it("a new device, an invalid token and an old deterministic cookie are not trusted", async () => {
    await enter();
    expect(await device.findTrustedDevice(null)).toBeNull();
    expect(await device.findTrustedDevice(undefined)).toBeNull();
    expect(await device.findTrustedDevice("")).toBeNull();
    expect(await device.findTrustedDevice("not a token")).toBeNull();
    expect(await device.findTrustedDevice("x".repeat(500))).toBeNull();
    // Well-formed but unknown (a fresh random token, and an old-style HMAC value).
    expect(await device.findTrustedDevice(randomBytes(32).toString("base64url"))).toBeNull();
    const { createHmac } = await import("node:crypto");
    const legacy = createHmac("sha256", process.env.AUTH_SECRET!).update("trusted-device:owner:abc").digest("base64url");
    expect(await device.findTrustedDevice(legacy)).toBeNull();

    // The cookie-level check clears an unknown cookie.
    jar.cookies.set(device.DEVICE_COOKIE, legacy);
    expect(await device.isTrustedDevice()).toBe(false);
    expect(jar.cookies.has(device.DEVICE_COOKIE)).toBe(false);
    expect(jar.sets.at(-1)).toMatchObject({ name: device.DEVICE_COOKIE, value: "", options: { maxAge: 0, path: "/", httpOnly: true, sameSite: "lax" } });

    // A failed entry with an unknown token reports it as untrusted, so the action clears it.
    const failed = await access.enterOwner({ code: "wrong code here", ipHash: net(), userAgent: CHROME, deviceToken: legacy });
    expect(failed).toEqual({ ok: false, reason: "invalid", deviceTrusted: false });
  });

  it("an expired device is not trusted, and a used one slides its expiry", async () => {
    const { device: d } = await enter();
    const t = dbmod.schema.trustedDevices;
    await dbmod.db().update(t).set({ expiresAt: new Date(Date.now() - 1000) }).where(orm.eq(t.id, d.id));
    expect(await device.findTrustedDevice(d.token)).toBeNull();
    expect(await device.listTrustedDevices(d.token)).toHaveLength(0);
    // Entering again from it issues a new device.
    const fresh = await enter(d.token);
    expect(fresh.device.issued).toBe(true);
    expect(fresh.device.token).not.toBe(d.token);

    // Sliding: a device last used two hours ago with 10 days left is pushed back to 90 days.
    await dbmod.db()
      .update(t)
      .set({ lastUsedAt: new Date(Date.now() - 2 * 3600_000), expiresAt: new Date(Date.now() + 10 * 86_400_000) })
      .where(orm.eq(t.id, fresh.device.id));
    const found = await device.findTrustedDevice(fresh.device.token);
    expect((found!.expiresAt.getTime() - Date.now()) / 86_400_000).toBeGreaterThan(89.9);
    const row = await deviceRow(fresh.device.id);
    expect(Date.now() - row.lastUsedAt.getTime()).toBeLessThan(60_000);
  });

  it("a trusted device bypasses only the per-identifier limit, never the per-network ones", async () => {
    const { device: d } = await enter();
    const a = dbmod.schema.accessAttempts;
    // 50 owner failures spread over 50 networks: the overall limit is reached.
    await dbmod.db().insert(a).values(Array.from({ length: rateLimit.LIMITS.perIdentifier }, () => ({ identifier: access.OWNER_IDENTIFIER, ipHash: net(), success: false })));

    expect(await access.enterOwner({ code: CODE, ipHash: net(), userAgent: CHROME, deviceToken: null })).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await access.enterOwner({ code: CODE, ipHash: net(), userAgent: CHROME, deviceToken: randomBytes(32).toString("base64url") })).toMatchObject({
      ok: false,
      reason: "rate_limited",
    });

    // Per identifier from one network (5): the trusted device is still blocked.
    const pairNet = net();
    await dbmod.db().insert(a).values(Array.from({ length: rateLimit.LIMITS.perPair }, () => ({ identifier: access.OWNER_IDENTIFIER, ipHash: pairNet, success: false })));
    expect(await access.enterOwner({ code: CODE, ipHash: pairNet, userAgent: CHROME, deviceToken: d.token })).toEqual({ ok: false, reason: "rate_limited", deviceTrusted: true });

    // One network across identifiers (20): the trusted device is still blocked.
    const sprayNet = net();
    await dbmod.db().insert(a).values(Array.from({ length: rateLimit.LIMITS.perNetwork }, (_, i) => ({ identifier: `share:test-${suffix()}-${i}`, ipHash: sprayNet, success: false })));
    expect(await access.enterOwner({ code: CODE, ipHash: sprayNet, userAgent: CHROME, deviceToken: d.token })).toEqual({ ok: false, reason: "rate_limited", deviceTrusted: true });
    await dbmod.db().delete(a).where(orm.eq(a.ipHash, sprayNet));

    // From a clean network the trusted device gets past the overall limit, and still needs the code.
    expect(await access.enterOwner({ code: "not the code", ipHash: net(), userAgent: CHROME, deviceToken: d.token })).toEqual({ ok: false, reason: "invalid", deviceTrusted: true });
    const ok = await access.enterOwner({ code: CODE, ipHash: net(), userAgent: CHROME, deviceToken: d.token });
    expect(ok.ok).toBe(true);
  });

  it("revoke one", async () => {
    const a = await enter();
    const b = await enter();
    expect(await device.revokeTrustedDevice(a.device.id)).toBe(true);
    expect(await device.revokeTrustedDevice(a.device.id)).toBe(false);
    expect(await device.findTrustedDevice(a.device.token)).toBeNull();
    expect(await device.findTrustedDevice(b.device.token)).not.toBeNull();
    expect((await device.listTrustedDevices()).map((r) => r.id)).toEqual([b.device.id]);
    // "Sign out and forget this device" revokes by token.
    expect(await device.revokeTrustedDeviceByToken(b.device.token)).toBe(true);
    expect(await device.findTrustedDevice(b.device.token)).toBeNull();
    // The sessions those entries opened are untouched.
    expect(await session.validateSessionToken(a.session.token)).not.toBeNull();
  });

  it("revoke all", async () => {
    const a = await enter();
    const b = await enter();
    expect(await device.revokeAllTrustedDevices()).toBe(2);
    expect(await device.findTrustedDevice(a.device.token)).toBeNull();
    expect(await device.findTrustedDevice(b.device.token)).toBeNull();
    expect(await device.listTrustedDevices()).toHaveLength(0);
    expect(await session.validateSessionToken(a.session.token)).not.toBeNull();
  });

  it("sign out everywhere ends every session and revokes every device", async () => {
    const a = await enter();
    const b = await enter();
    expect(await session.endAllOwnerAccess()).toEqual({ sessions: 2, devices: 2 });
    for (const e of [a, b]) {
      expect(await session.validateSessionToken(e.session.token)).toBeNull();
      expect(await device.findTrustedDevice(e.device.token)).toBeNull();
    }
  });

  it("changing the access code revokes every trusted device", async () => {
    const a = await enter();
    const b = await enter();
    const changed = await access.changeOwnerCode({
      currentCode: CODE,
      newCode: "a brand new code",
      confirmCode: "a brand new code",
      keepSessionId: a.session.sessionId,
      ipHash: net(),
    });
    expect(changed).toEqual({ ok: true, signedOut: 1, devicesRevoked: 2 });
    expect(await device.findTrustedDevice(a.device.token)).toBeNull();
    expect(await device.findTrustedDevice(b.device.token)).toBeNull();
    expect(await session.validateSessionToken(a.session.token)).not.toBeNull();
    expect(await session.validateSessionToken(b.session.token)).toBeNull();
  });

  it("the device cookie alone never satisfies requireOwner or the proxy", async () => {
    const { requireOwner, UnauthorizedError } = await import("@/lib/auth/dal");
    const entry = await enter();

    // Only a valid trusted-device cookie: denied.
    jar.cookies.set(device.DEVICE_COOKIE, entry.device.token);
    await expect(requireOwner()).rejects.toBeInstanceOf(UnauthorizedError);
    // The device token is not a session token either.
    expect(await session.validateSessionToken(entry.device.token)).toBeNull();
    jar.cookies.set(session.SESSION_COOKIE, entry.device.token);
    await expect(requireOwner()).rejects.toBeInstanceOf(UnauthorizedError);

    // With the real session cookie: allowed.
    jar.cookies.set(session.SESSION_COOKIE, entry.session.token);
    await expect(requireOwner()).resolves.toMatchObject({ sessionId: entry.session.sessionId });

    // proxy.ts: a request carrying only the device cookie is sent to the entrance.
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const req = new NextRequest("http://journal.test/trades", { headers: { cookie: `${device.DEVICE_COOKIE}=${entry.device.token}` } });
    const res = proxy(req);
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/enter");
  });
});
