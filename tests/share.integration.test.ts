/**
 * Guest sharing against a real PostgreSQL database (journal_test): the right
 * code opens exactly the shared resource; wrong, expired and revoked shares
 * are refused (revocation also ends established guest sessions); a guest of
 * share X cannot reach trade Y, review Z or media outside X; projections
 * never carry private fields.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

const suffix = () => randomBytes(6).toString("hex");
const SECRET_PRIVATE = `SECRET-PRIVATE-NOTE-${suffix()}`;
const SECRET_REF = `SECRET-EXTERNAL-REF-${suffix()}`;
const SECRET_ACCOUNT_NOTES = `SECRET-ACCOUNT-NOTES-${suffix()}`;
const SECRET_NICKNAME = `Secret Nickname ${suffix()}`;
const PUBLIC_NOTE = `visible note ${suffix()}`;
const CODE = "guest code 123";

describe.skipIf(!TEST_URL)("guest shares (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let svc: typeof import("@/lib/share/service");
  let proj: typeof import("@/lib/share/projections");
  let orm: typeof import("drizzle-orm");

  let accountId: string;
  let tradeX: string;
  let tradeY: string;
  let mediaX: string;
  let mediaY: string;
  let reviewZ: string;
  const shareIds: string[] = [];
  const ipHashes: string[] = [];
  const net = () => {
    const h = `test-share-net-${suffix()}`;
    ipHashes.push(h);
    return h;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: TEST_URL, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();

    dbmod = await import("@/db");
    svc = await import("@/lib/share/service");
    proj = await import("@/lib/share/projections");
    orm = await import("drizzle-orm");
    const instruments = await import("@/lib/journal/server/instruments");
    const s = dbmod.schema;
    const db = dbmod.db();

    const instrument = await instruments.ensureEurUsdInstrument();
    const [account] = await db
      .insert(s.tjAccounts)
      .values({
        slug: `test-share-${suffix()}`,
        nickname: SECRET_NICKNAME,
        assetClass: "forex",
        currency: "USD",
        startingBalance: 123_456.78,
        recordedBalance: 987_654.32,
        recordedEquity: 876_543.21,
        externalRef: SECRET_REF,
        notes: SECRET_ACCOUNT_NOTES,
      })
      .returning();
    accountId = account.id;

    const trade = (date: string, net: number) => ({
      slug: `test-share-trade-${suffix()}`,
      assetClass: "forex" as const,
      accountId,
      instrumentId: instrument.id,
      direction: "long" as const,
      status: "closed",
      tradeDate: date,
      openedAt: new Date(`${date}T09:00:00Z`),
      closedAt: new Date(`${date}T10:00:00Z`),
      entryPrice: 1.085,
      exitPrice: 1.0875,
      quantity: 1,
      initialRisk: 100,
      currency: "USD",
      grossPnl: net + 7,
      commission: 7,
      netPnl: net,
      realizedR: net / 100,
      balanceAtEntry: 555_555.55,
      thesis: "thesis text",
      notes: PUBLIC_NOTE,
      lesson: "lesson text",
      privateNotes: SECRET_PRIVATE,
      executionRating: 4,
      disciplineRating: 5,
    });
    const [x] = await db.insert(s.tjTrades).values(trade("2026-11-03", 150)).returning({ id: s.tjTrades.id });
    const [y] = await db.insert(s.tjTrades).values(trade("2026-11-04", -80)).returning({ id: s.tjTrades.id });
    tradeX = x.id;
    tradeY = y.id;

    const media = async () => {
      const [m] = await db
        .insert(s.media)
        .values({ storageKey: `media/2026/11/test-${suffix()}.png`, filename: "shot.png", mimeType: "image/png", status: "ready" })
        .returning({ id: s.media.id });
      return m.id;
    };
    mediaX = await media();
    mediaY = await media();
    await db.insert(s.tjTradeMedia).values([
      { tradeId: tradeX, mediaId: mediaX, kind: "entry" },
      { tradeId: tradeY, mediaId: mediaY, kind: "entry" },
    ]);

    // A weekly review well in the past (1970s, a Monday) so it never collides with real or other tests' data.
    const monday = new Date("1970-01-05T00:00:00Z");
    monday.setUTCDate(monday.getUTCDate() + 7 * Math.floor(Math.random() * 900));
    const start = monday.toISOString().slice(0, 10);
    const sunday = new Date(monday.getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
    await db.delete(s.tjReviews).where(orm.and(orm.eq(s.tjReviews.kind, "weekly"), orm.eq(s.tjReviews.scope, "forex"), orm.eq(s.tjReviews.periodStart, start)));
    const [z] = await db
      .insert(s.tjReviews)
      .values({ kind: "weekly", scope: "forex", periodStart: start, periodEnd: sunday, slug: `test-share-review-${suffix()}`, title: "Week", reflection: { wentWell: "Patience." } })
      .returning({ id: s.tjReviews.id });
    reviewZ = z.id;
  });

  afterAll(async () => {
    const { inArray, eq } = orm;
    const s = dbmod.schema;
    const db = dbmod.db();
    if (shareIds.length) await db.delete(s.shares).where(inArray(s.shares.id, shareIds));
    if (ipHashes.length) await db.delete(s.accessAttempts).where(inArray(s.accessAttempts.ipHash, ipHashes));
    if (tradeX) await db.delete(s.tjTrades).where(inArray(s.tjTrades.id, [tradeX, tradeY]));
    if (mediaX) await db.delete(s.media).where(inArray(s.media.id, [mediaX, mediaY]));
    if (reviewZ) await db.delete(s.tjReviews).where(eq(s.tjReviews.id, reviewZ));
    if (accountId) await db.delete(s.tjAccounts).where(eq(s.tjAccounts.id, accountId));
    await globalThis.__journalPool?.end();
  });

  async function share(input: Partial<import("@/lib/share/service").CreateShareInput> = {}) {
    const created = await svc.createShare({ resourceType: "trade", resourceId: tradeX, title: "A trade", code: CODE, expiry: "7", includeNotes: true, includeMedia: true, ...input });
    shareIds.push(created.id);
    return created;
  }

  async function enter(publicId: string, code = CODE) {
    return svc.enterShare({ publicId, code, ipHash: net() });
  }

  it("stores only the code hash and returns the code once", async () => {
    const created = await share();
    expect(created.code).toBe(CODE);
    const [row] = await dbmod.db().select().from(dbmod.schema.shares).where(orm.eq(dbmod.schema.shares.id, created.id));
    expect(row.codeHash).toMatch(/^scrypt\$/);
    expect(row.codeHash).not.toContain(CODE);
    expect(JSON.stringify(await svc.listShares())).not.toContain(row.codeHash);
    expect(Buffer.from(created.publicId, "base64url")).toHaveLength(16);
  });

  it("generates a 10-character code when asked", async () => {
    const created = await share({ generateCode: true, code: null });
    expect(created.code).toMatch(/^[A-Z2-9]{10}$/);
    expect((await enter(created.publicId, created.code)).ok).toBe(true);
  });

  it("the correct code grants exactly its resource", async () => {
    const created = await share();
    const entered = await enter(created.publicId);
    expect(entered.ok).toBe(true);
    if (!entered.ok) return;
    const guest = await svc.resolveGuestShare(created.publicId, entered.token);
    expect(guest?.resourceType).toBe("trade");
    expect(guest?.resourceId).toBe(tradeX);
    const view = await proj.loadShareView(guest!);
    expect(view?.kind).toBe("trade");
    if (view?.kind !== "trade") return;
    expect(view.trade.netPnl).toBe(150);
    expect(view.trade.executionRating).toBe(4);
    expect(view.trade.notes).toBe(PUBLIC_NOTE);
    expect((view.media ?? []).map((m) => m.url)).toEqual([`/s/${created.publicId}/media/${mediaX}`]);
    const [row] = await dbmod.db().select().from(dbmod.schema.shares).where(orm.eq(dbmod.schema.shares.id, created.id));
    expect(row.accessCount).toBe(1);
    expect(row.lastAccessedAt).not.toBeNull();
  });

  it("a wrong code is rejected and rate limited per share and network", async () => {
    const created = await share();
    const ip = net();
    for (let i = 0; i < 5; i++) expect(await svc.enterShare({ publicId: created.publicId, code: `wrong ${i}`, ipHash: ip })).toEqual({ ok: false, reason: "invalid" });
    expect(await svc.enterShare({ publicId: created.publicId, code: CODE, ipHash: ip })).toEqual({ ok: false, reason: "rate_limited" });
    expect((await enter(created.publicId)).ok).toBe(true);
  });

  it("unknown, expired and revoked shares are all just unavailable", async () => {
    expect(await enter("AAAAAAAAAAAAAAAAAAAAAA")).toEqual({ ok: false, reason: "unavailable" });
    expect(await enter("not-an-id")).toEqual({ ok: false, reason: "unavailable" });
    expect(await svc.shareEntrance("AAAAAAAAAAAAAAAAAAAAAA")).toBeNull();

    const expired = await share();
    await dbmod.db().update(dbmod.schema.shares).set({ expiresAt: new Date(Date.now() - 1000) }).where(orm.eq(dbmod.schema.shares.id, expired.id));
    expect(await enter(expired.publicId)).toEqual({ ok: false, reason: "unavailable" });
    expect(await svc.shareEntrance(expired.publicId)).toBeNull();

    const revoked = await share();
    await svc.revokeShare(revoked.id);
    expect(await enter(revoked.publicId)).toEqual({ ok: false, reason: "unavailable" });
    expect(await svc.shareEntrance(revoked.publicId)).toBeNull();
  });

  it("revoking or expiring a share ends established guest sessions", async () => {
    const created = await share();
    const entered = await enter(created.publicId);
    if (!entered.ok) throw new Error("entry failed");
    expect(await svc.resolveGuestShare(created.publicId, entered.token)).not.toBeNull();
    await svc.revokeShare(created.id);
    expect(await svc.resolveGuestShare(created.publicId, entered.token)).toBeNull();

    const later = await share();
    const e2 = await enter(later.publicId);
    if (!e2.ok) throw new Error("entry failed");
    await dbmod.db().update(dbmod.schema.shares).set({ expiresAt: new Date(Date.now() - 1000) }).where(orm.eq(dbmod.schema.shares.id, later.id));
    expect(await svc.resolveGuestShare(later.publicId, e2.token)).toBeNull();
  });

  it("guest sessions never outlive the share (and at most 7 days)", async () => {
    const created = await share({ expiry: "1" });
    const entered = await enter(created.publicId);
    if (!entered.ok) throw new Error("entry failed");
    const [row] = await dbmod.db().select().from(dbmod.schema.shares).where(orm.eq(dbmod.schema.shares.id, created.id));
    expect(entered.expiresAt.getTime()).toBeLessThanOrEqual(row.expiresAt!.getTime());
    const open = await share({ expiry: "none" });
    const e2 = await enter(open.publicId);
    if (!e2.ok) throw new Error("entry failed");
    expect(e2.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 7 * 24 * 60 * 60 * 1000 + 1000);
  });

  it("a guest of share X cannot read trade Y, review Z or media outside X", async () => {
    const x = await share();
    const y = await share({ resourceId: tradeY, title: "Trade Y" });
    const z = await share({ resourceType: "weekly_review", resourceId: reviewZ, title: "Review Z" });
    const entered = await enter(x.publicId);
    if (!entered.ok) throw new Error("entry failed");

    // The X session does not open Y or Z.
    expect(await svc.resolveGuestShare(y.publicId, entered.token)).toBeNull();
    expect(await svc.resolveGuestShare(z.publicId, entered.token)).toBeNull();

    const guest = (await svc.resolveGuestShare(x.publicId, entered.token))!;
    expect(await proj.shareMediaRow(guest, mediaX)).not.toBeNull();
    expect(await proj.shareMediaRow(guest, mediaY)).toBeNull();
    expect(await proj.shareMediaRow(guest, "00000000-0000-4000-8000-000000000000")).toBeNull();

    const json = JSON.stringify(await proj.loadShareView(guest));
    expect(json).not.toContain(tradeY);
    expect(json).not.toContain(mediaY);
    expect(json).not.toContain(tradeX); // not even its own id
  });

  it("media is withheld when the share excludes it, and notes when it excludes notes", async () => {
    const created = await share({ includeMedia: false, includeNotes: false });
    const entered = await enter(created.publicId);
    if (!entered.ok) throw new Error("entry failed");
    const guest = (await svc.resolveGuestShare(created.publicId, entered.token))!;
    expect(await proj.shareMediaRow(guest, mediaX)).toBeNull();
    const view = await proj.loadShareView(guest);
    if (view?.kind !== "trade") throw new Error("expected a trade view");
    expect(view.media).toBeUndefined();
    expect(view.trade.notes).toBeUndefined();
    expect(view.trade.lesson).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain(PUBLIC_NOTE);
  });

  it("review and report shares serve their own figures", async () => {
    const z = await share({ resourceType: "weekly_review", resourceId: reviewZ, title: "Review Z" });
    const ez = await enter(z.publicId);
    if (!ez.ok) throw new Error("entry failed");
    const review = await proj.loadShareView((await svc.resolveGuestShare(z.publicId, ez.token))!);
    expect(review?.kind).toBe("review");
    if (review?.kind === "review") {
      expect(review.report.status).toBe("ended");
      expect(review.reflection).toEqual([{ key: "wentWell", label: "What went well?", text: "Patience." }]);
    }

    const r = await share({ resourceType: "report", resourceId: null, report: { scope: "forex", from: "2026-11-03", to: "2026-11-04" }, title: "November" });
    const er = await enter(r.publicId);
    if (!er.ok) throw new Error("entry failed");
    const report = await proj.loadShareView((await svc.resolveGuestShare(r.publicId, er.token))!);
    expect(report?.kind).toBe("report");
    if (report?.kind === "report") {
      expect(report.report.trades).toBeGreaterThanOrEqual(2);
      expect((report.curves ?? []).every((c) => c.points.every((p) => !/[0-9a-f]{8}-/.test(p.tradeId)))).toBe(true);
    }
  });

  it("projections never contain private notes, account references or balances", async () => {
    const views = [];
    for (const input of [
      {},
      { resourceType: "weekly_review" as const, resourceId: reviewZ },
      { resourceType: "report" as const, resourceId: null, report: { scope: "combined", from: "2026-11-01", to: "2026-11-30" } },
    ]) {
      const created = await share(input);
      const entered = await enter(created.publicId);
      if (!entered.ok) throw new Error("entry failed");
      views.push(await proj.loadShareView((await svc.resolveGuestShare(created.publicId, entered.token))!));
    }
    const json = JSON.stringify(views);
    for (const secret of [SECRET_PRIVATE, SECRET_REF, SECRET_ACCOUNT_NOTES, SECRET_NICKNAME, "987654.32", "876543.21", "123456.78", "555555.55", accountId]) {
      expect(json).not.toContain(secret);
    }
    for (const key of ["privateNotes", "externalRef", "recordedBalance", "recordedEquity", "startingBalance", "balanceAtEntry", "accountNickname", "accountId", "slug"]) {
      expect(json).not.toContain(`"${key}"`);
    }
  });

  it("validates new shares", async () => {
    await expect(svc.createShare({ resourceType: "trade", resourceId: tradeX, title: "x", code: "short" })).rejects.toThrow(/8/);
    await expect(svc.createShare({ resourceType: "trade", resourceId: "00000000-0000-4000-8000-000000000000", title: "x", code: CODE })).rejects.toThrow(/no longer exists/);
    await expect(svc.createShare({ resourceType: "monthly_review", resourceId: reviewZ, title: "x", code: CODE })).rejects.toThrow(/no longer exists/);
    await expect(svc.createShare({ resourceType: "report", report: { scope: "forex", from: "2026-12-01", to: "2026-11-01" }, title: "x", code: CODE })).rejects.toThrow(/start date/);
    await expect(svc.createShare({ resourceType: "trade", resourceId: tradeX, title: "x", code: CODE, expiry: "custom", expiresOn: "2000-01-01" })).rejects.toThrow(/future/);
  });

  it("lists, revokes and deletes", async () => {
    const created = await share();
    let item = (await svc.listShares()).find((s) => s.id === created.id);
    expect(item?.status).toBe("active");
    expect(item?.resourceLabel).toContain("EURUSD");
    expect((await svc.sharesForResource("trade", tradeX)).some((s) => s.id === created.id)).toBe(true);
    expect((await svc.sharesForResource("trade", tradeY)).some((s) => s.id === created.id)).toBe(false);
    await svc.revokeShare(created.id);
    item = (await svc.listShares()).find((s) => s.id === created.id);
    expect(item?.status).toBe("revoked");
    expect(await svc.deleteShare(created.id)).toBe(true);
    expect((await svc.listShares()).some((s) => s.id === created.id)).toBe(false);
  });
});
