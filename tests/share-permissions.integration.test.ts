/**
 * Granular guest permissions against a real PostgreSQL database
 * (journal_test): for every category, a share without it never carries that
 * category's fields (serialised projection and rendered guest HTML); the
 * guest media route serves only granted screenshot kinds; legacy shares
 * (permissions {}) behave as before; guessed ids and other resources are
 * all "not available"; revoked/expired shares are refused even with an open
 * session; private notes never appear under any combination of flags.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookie.value ? { name: "journal_share", value: cookie.value } : undefined), set: () => {} }),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

const sfx = randomBytes(5).toString("hex");
const M = (name: string) => `MARK-${name}-${sfx}`;
const SECRET_PRIVATE = M("PRIVATE-NOTE");
const CODE = "permission code 42";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const KINDS = ["before", "entry", "exit", "post", "other"] as const;

/** Every SharedTrade key and text marker a trade category controls. */
const TRADE_CATEGORY_FIELDS: Record<string, { keys: string[]; markers: string[]; html: string[] }> = {
  execution: { keys: ["instrument", "direction", "status", "accountLabel", "tradeDate", "openedAt", "closedAt", "session"], markers: ["EURUSD", "1997-"], html: ["EURUSD", "opened"] },
  prices: { keys: ["entryPrice", "exitPrice", "stopLoss", "takeProfit"], markers: ["1.08519", "1.08777", "1.08333", "1.09111"], html: ["Stop loss", "Take profit"] },
  size: { keys: ["quantity", "quantityLabel", "notional", "leverage", "sizeInput"], markers: ["0.3719", "4015.21"], html: ["Quantity", "Size as typed"] },
  risk: { keys: ["initialRisk", "riskPct", "plannedRr", "realizedR"], markers: ["123.45", "2.61", "1.93"], html: ["Initial risk", "Planned R:R"] },
  pnl: { keys: ["grossPnl", "commission", "financing", "otherCosts", "netPnl", "pips"], markers: ["251.13", "242.67", "7.29"], html: ["Net P&amp;L", "Gross P&amp;L", "Commission"] },
  strategy: {
    keys: ["strategies", "setups", "entryModels", "timeframe", "analysisTimeframes", "confluences", "marketBias", "thesis"],
    markers: [M("STRATEGY"), M("SETUP"), M("MODEL"), M("CONFLUENCE"), M("BIAS"), M("THESIS")],
    html: [M("STRATEGY"), M("CONFLUENCE"), M("THESIS")],
  },
  thesis: { keys: ["thesis"], markers: [M("THESIS")], html: [M("THESIS")] },
  entryReason: { keys: ["entryReason"], markers: [M("ENTRY-REASON")], html: [M("ENTRY-REASON")] },
  exitReason: { keys: ["exitReason"], markers: [M("EXIT-REASON")], html: [M("EXIT-REASON")] },
  psychology: { keys: ["emotionBefore", "emotionDuring", "emotionAfter"], markers: [M("EMO-BEFORE"), M("EMO-DURING"), M("EMO-AFTER")], html: [M("EMO-BEFORE")] },
  discipline: { keys: ["disciplineRating", "planFollowed", "followedRules"], markers: [], html: ["Discipline", "Plan followed", "5 / 5"] },
  executionRating: { keys: ["executionRating"], markers: [], html: ["4 / 5"] },
  mistakes: { keys: ["mistakes"], markers: [M("MISTAKE")], html: [M("MISTAKE")] },
  notes: { keys: ["notes", "lesson"], markers: [M("NOTE"), M("LESSON")], html: [M("NOTE"), M("LESSON")] },
};

describe.skipIf(!TEST_URL)("guest share permissions (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let svc: typeof import("@/lib/share/service");
  let proj: typeof import("@/lib/share/projections");
  let perms: typeof import("@/lib/share/permissions");
  let orm: typeof import("drizzle-orm");
  let route: typeof import("@/app/s/[publicId]/media/[id]/route");
  let GuestView: typeof import("@/components/share/guest-view").GuestView;
  let storage: typeof import("@/lib/storage").storage;

  let accountId = "";
  let tradeA = "";
  let tradeB = "";
  const mediaByKind = {} as Record<(typeof KINDS)[number], string>;
  let mediaB = "";
  const storageKeys: string[] = [];
  const strategyIds: string[] = [];
  let tagId = "";
  const reviewIds: string[] = [];
  let weeklyId = "";
  let monthlyId = "";
  let monthStart = "";
  let monthEnd = "";
  const shareIds: string[] = [];
  const ipHashes: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.STORAGE_DRIVER = "db";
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
    perms = await import("@/lib/share/permissions");
    orm = await import("drizzle-orm");
    route = await import("@/app/s/[publicId]/media/[id]/route");
    ({ GuestView } = await import("@/components/share/guest-view"));
    ({ storage } = await import("@/lib/storage"));
    const instruments = await import("@/lib/journal/server/instruments");
    const s = dbmod.schema;
    const db = dbmod.db();

    // A random month in 1975–1999, so the review and report ranges hold only this test's trades.
    const year = 1975 + Math.floor(Math.random() * 25);
    const month = 1 + Math.floor(Math.random() * 12);
    monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
    monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    // The second Monday of the month: its whole week lies inside the month.
    const first = new Date(`${monthStart}T00:00:00Z`);
    const monday = new Date(first.getTime() + (((8 - first.getUTCDay()) % 7) + 7) * 86_400_000);
    const day1 = monday.toISOString().slice(0, 10);
    const day2 = new Date(monday.getTime() + 86_400_000).toISOString().slice(0, 10);
    const sunday = new Date(monday.getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
    TRADE_CATEGORY_FIELDS.execution.markers = ["EURUSD", day1];

    const instrument = await instruments.ensureEurUsdInstrument();
    const [account] = await db
      .insert(s.tjAccounts)
      .values({ slug: `test-perm-${sfx}`, nickname: `Perm ${sfx}`, assetClass: "forex", currency: "USD", startingBalance: 10_000 })
      .returning({ id: s.tjAccounts.id });
    accountId = account.id;

    const trade = (date: string, net: number) => ({
      slug: `test-perm-trade-${randomBytes(5).toString("hex")}`,
      assetClass: "forex" as const,
      accountId,
      instrumentId: instrument.id,
      direction: "long" as const,
      status: "closed",
      tradeDate: date,
      openedAt: new Date(`${date}T09:00:00Z`),
      closedAt: new Date(`${date}T10:00:00Z`),
      entryPrice: 1.08519,
      exitPrice: 1.08777,
      stopLoss: 1.08333,
      takeProfit: 1.09111,
      quantity: 0.3719,
      sizeInput: { unit: "quote" as const, amount: 4015.21, currency: "USD", price: 1.08501 },
      initialRisk: 123.45,
      riskPct: 0.77,
      plannedRr: 2.61,
      realizedR: 1.93,
      currency: "USD",
      grossPnl: 251.13,
      commission: 7.29,
      otherCosts: 1.17,
      netPnl: net,
      session: "london",
      timeframe: "M15",
      marketBias: M("BIAS"),
      entryModel: M("MODEL"),
      entryModels: [M("MODEL")],
      analysisTimeframes: ["H4"],
      confluences: [M("CONFLUENCE")],
      planFollowed: "yes",
      followedRules: true,
      executionRating: 4,
      disciplineRating: 5,
      emotionBefore: M("EMO-BEFORE"),
      emotionDuring: M("EMO-DURING"),
      emotionAfter: M("EMO-AFTER"),
      thesis: M("THESIS"),
      entryReason: M("ENTRY-REASON"),
      exitReason: M("EXIT-REASON"),
      notes: M("NOTE"),
      lesson: M("LESSON"),
      privateNotes: SECRET_PRIVATE,
    });
    const [a] = await db.insert(s.tjTrades).values(trade(day1, 242.67)).returning({ id: s.tjTrades.id });
    const [b] = await db.insert(s.tjTrades).values(trade(day2, -55.5)).returning({ id: s.tjTrades.id });
    tradeA = a.id;
    tradeB = b.id;

    const [strategy] = await db.insert(s.tjStrategies).values({ kind: "strategy", name: M("STRATEGY"), slug: `test-perm-strategy-${sfx}` }).returning({ id: s.tjStrategies.id });
    const [setup] = await db.insert(s.tjStrategies).values({ kind: "setup", name: M("SETUP"), slug: `test-perm-setup-${sfx}` }).returning({ id: s.tjStrategies.id });
    strategyIds.push(strategy.id, setup.id);
    const [tag] = await db.insert(s.tjTags).values({ kind: "mistake", name: M("MISTAKE"), slug: `test-perm-mistake-${sfx}` }).returning({ id: s.tjTags.id });
    tagId = tag.id;
    for (const t of [tradeA, tradeB]) {
      await db.insert(s.tjTradeStrategies).values([
        { tradeId: t, strategyId: strategy.id },
        { tradeId: t, strategyId: setup.id },
      ]);
      await db.insert(s.tjTradeTags).values({ tradeId: t, tagId: tag.id });
    }

    const addMedia = async (tradeId: string, kind: string) => {
      const id = randomUUID();
      const storageKey = `media/1999/01/${id}.png`;
      await storage().put(storageKey, PNG, "image/png");
      storageKeys.push(storageKey);
      await db.insert(s.media).values({ id, storageKey, filename: `${kind}.png`, mimeType: "image/png", status: "ready", alt: `${kind} shot ${sfx}` });
      await db.insert(s.tjTradeMedia).values({ tradeId, mediaId: id, kind });
      return id;
    };
    for (const kind of KINDS) mediaByKind[kind] = await addMedia(tradeA, kind);
    mediaB = await addMedia(tradeB, "entry");

    const weeklyReflection = Object.fromEntries(
      (await import("@/lib/journal/constants")).WEEKLY_REFLECTION_SECTIONS.map(([key]) => [key, M(`W-${key}`)]),
    );
    const monthlyReflection = Object.fromEntries(
      (await import("@/lib/journal/constants")).MONTHLY_REFLECTION_SECTIONS.map(([key]) => [key, M(`M-${key}`)]),
    );
    const { and, eq } = orm;
    await db.delete(s.tjReviews).where(and(eq(s.tjReviews.kind, "weekly"), eq(s.tjReviews.scope, "forex"), eq(s.tjReviews.periodStart, day1)));
    await db.delete(s.tjReviews).where(and(eq(s.tjReviews.kind, "monthly"), eq(s.tjReviews.scope, "forex"), eq(s.tjReviews.periodStart, monthStart)));
    const [w] = await db
      .insert(s.tjReviews)
      .values({ kind: "weekly", scope: "forex", periodStart: day1, periodEnd: sunday, slug: `test-perm-w-${sfx}`, title: "Week", reflection: weeklyReflection })
      .returning({ id: s.tjReviews.id });
    const [m] = await db
      .insert(s.tjReviews)
      .values({ kind: "monthly", scope: "forex", periodStart: monthStart, periodEnd: monthEnd, slug: `test-perm-m-${sfx}`, title: "Month", reflection: monthlyReflection })
      .returning({ id: s.tjReviews.id });
    weeklyId = w.id;
    monthlyId = m.id;
    reviewIds.push(w.id, m.id);
  });

  afterAll(async () => {
    if (!dbmod) return;
    const { inArray, eq } = orm;
    const s = dbmod.schema;
    const db = dbmod.db();
    if (shareIds.length) await db.delete(s.shares).where(inArray(s.shares.id, shareIds));
    if (ipHashes.length) await db.delete(s.accessAttempts).where(inArray(s.accessAttempts.ipHash, ipHashes));
    if (tradeA) await db.delete(s.tjTrades).where(inArray(s.tjTrades.id, [tradeA, tradeB]));
    if (strategyIds.length) await db.delete(s.tjStrategies).where(inArray(s.tjStrategies.id, strategyIds));
    if (tagId) await db.delete(s.tjTags).where(eq(s.tjTags.id, tagId));
    const mediaIds = [...Object.values(mediaByKind), mediaB].filter(Boolean);
    if (mediaIds.length) await db.delete(s.media).where(inArray(s.media.id, mediaIds));
    for (const key of storageKeys) await storage().delete(key);
    if (reviewIds.length) await db.delete(s.tjReviews).where(inArray(s.tjReviews.id, reviewIds));
    if (accountId) await db.delete(s.tjAccounts).where(eq(s.tjAccounts.id, accountId));
    await globalThis.__journalPool?.end();
  });

  /* -------------------------------- helpers -------------------------------- */

  type Input = Partial<import("@/lib/share/service").CreateShareInput>;
  async function share(input: Input = {}) {
    const created = await svc.createShare({ resourceType: "trade", resourceId: tradeA, title: "A trade", code: CODE, expiry: "7", ...input });
    shareIds.push(created.id);
    return created;
  }
  async function enter(publicId: string) {
    const ipHash = `test-perm-net-${randomBytes(6).toString("hex")}`;
    ipHashes.push(ipHash);
    const entered = await svc.enterShare({ publicId, code: CODE, ipHash });
    if (!entered.ok) throw new Error(`entry failed: ${entered.reason}`);
    return entered.token;
  }
  async function guestView(input: Input) {
    const created = await share(input);
    const token = await enter(created.publicId);
    const guest = await svc.resolveGuestShare(created.publicId, token);
    if (!guest) throw new Error("no guest share");
    return { created, token, view: await proj.loadShareView(guest) };
  }
  const html = (view: import("@/lib/share/types").ShareView) => renderToStaticMarkup(createElement(GuestView, { view }));
  async function getMedia(publicId: string, id: string, token: string | undefined) {
    cookie.value = token;
    try {
      return await route.GET(new Request(`http://localhost/s/${publicId}/media/${id}`), { params: Promise.resolve({ publicId, id }) } as never);
    } finally {
      cookie.value = undefined;
    }
  }
  const without = (type: import("@/lib/share/permissions").ShareResourceKind, key: string) => ({ ...perms.presetPermissions(type, "full"), [key]: false });

  /* --------------------------------- tests --------------------------------- */

  it("a full trade share carries every category (baseline for the exclusion checks)", async () => {
    const { view } = await guestView({ permissions: perms.presetPermissions("trade", "full") });
    const json = JSON.stringify(view);
    const page = html(view!);
    for (const { keys, markers, html: shown } of Object.values(TRADE_CATEGORY_FIELDS)) {
      for (const key of keys) expect(json).toContain(`"${key}":`);
      for (const marker of markers) expect(json).toContain(marker);
      for (const text of shown) expect(page).toContain(text);
    }
    for (const kind of KINDS) expect(json).toContain(mediaByKind[kind]);
    expect(json).not.toContain(mediaB);
  });

  for (const category of Object.keys(TRADE_CATEGORY_FIELDS)) {
    it(`trade share without "${category}" never contains its fields`, async () => {
      const { view } = await guestView({ permissions: without("trade", category) });
      if (view?.kind !== "trade") throw new Error("expected a trade view");
      const json = JSON.stringify(view);
      const page = html(view);
      const { keys, markers, html: shown } = TRADE_CATEGORY_FIELDS[category];
      for (const key of keys) {
        expect(json).not.toContain(`"${key}":`);
        expect(Object.hasOwn(view.trade, key)).toBe(false);
      }
      for (const marker of markers) expect(json).not.toContain(marker);
      for (const marker of markers.filter((x) => x.startsWith("MARK-"))) expect(page).not.toContain(marker);
      for (const text of shown) expect(page).not.toContain(text);
    });
  }

  it("screenshots: only granted kinds are projected, and other kinds are 404 from the guest media route", async () => {
    for (const kind of KINDS) {
      const created = await share({ permissions: without("trade", `media_${kind}`) });
      const token = await enter(created.publicId);
      const view = await proj.loadShareView((await svc.resolveGuestShare(created.publicId, token))!);
      const json = JSON.stringify(view);
      expect(json).not.toContain(mediaByKind[kind]);
      expect((await getMedia(created.publicId, mediaByKind[kind], token)).status).toBe(404);
      const other = KINDS.find((k) => k !== kind)!;
      expect(json).toContain(mediaByKind[other]);
      const ok = await getMedia(created.publicId, mediaByKind[other], token);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("private, no-store");
    }
    // No screenshot category at all: no media key, every image 404.
    const { created, token, view } = await guestView({ permissions: perms.presetPermissions("trade", "performance") });
    expect(view && "media" in view).toBe(false);
    for (const kind of KINDS) expect((await getMedia(created.publicId, mediaByKind[kind], token)).status).toBe(404);
  });

  it("weekly and monthly review shares: each category's blocks and reflection sections appear only when granted", async () => {
    const C = await import("@/lib/journal/constants");
    for (const [type, id, sections, prefix] of [
      ["weekly_review", weeklyId, C.WEEKLY_REFLECTION_SECTIONS, "W"],
      ["monthly_review", monthlyId, C.MONTHLY_REFLECTION_SECTIONS, "M"],
    ] as const) {
      const kind = type === "weekly_review" ? "weekly" : "monthly";
      const full = await guestView({ resourceType: type, resourceId: id, permissions: perms.presetPermissions(type, "full") });
      const fullJson = JSON.stringify(full.view);
      for (const [key] of sections) expect(fullJson).toContain(M(`${prefix}-${key}`));
      for (const block of Object.keys(perms.REVIEW_BLOCK_PERMISSION)) {
        if (block === "weeks" && kind === "weekly") continue;
        expect(fullJson).toContain(`"${block}":`);
      }
      expect(fullJson).toContain('"totalR":');

      for (const def of perms.REVIEW_PERMISSIONS) {
        const { view } = await guestView({ resourceType: type, resourceId: id, permissions: without(type, def.key) });
        if (view?.kind !== "review") throw new Error("expected a review view");
        const json = JSON.stringify(view);
        const page = html(view);
        for (const [key] of sections) {
          const marker = M(`${prefix}-${key}`);
          const granted = perms.reflectionSectionPermission(kind, key) !== def.key;
          expect(json.includes(marker)).toBe(granted);
          expect(page.includes(marker)).toBe(granted);
        }
        for (const [block, category] of Object.entries(perms.REVIEW_BLOCK_PERMISSION)) {
          if (category === def.key) expect(Object.hasOwn(view.report, block)).toBe(false);
        }
        if (def.key === "pnl") {
          for (const key of ["totalR", "net", "averageR", "expectancy", "profitFactor", "closedTradeDrawdown", "trend", "best", "worst"]) expect(json).not.toContain(`"${key}":`);
          expect(json).not.toContain("242.67");
          expect(page).not.toContain("Net P&amp;L");
        }
        if (def.key === "mistakes") expect(json).not.toContain(M("MISTAKE"));
        if (def.key === "strategy") {
          expect(json).not.toContain(M("STRATEGY"));
          expect(json).not.toContain(M("SETUP"));
        }
      }
    }
  });

  it("report shares: statistics, P&L/R and the equity curve are each withheld when not granted", async () => {
    const report = { scope: "forex", from: monthStart, to: monthEnd };
    const full = await guestView({ resourceType: "report", resourceId: null, report, permissions: perms.presetPermissions("report", "full") });
    const fullJson = JSON.stringify(full.view);
    for (const key of ['"trades":', '"byCurrency":', '"curves":', '"netR":']) expect(fullJson).toContain(key);
    expect(fullJson).toContain("187.17");

    const fields: Record<string, string[]> = {
      stats: ["wins", "losses", "winRate", "tradingDays", "ruleCompliance", "bestTrade", "groups", "mostCommonMistake", "rankedBy"],
      pnl: ["byCurrency", "netR", "averageR", "mainCurrency", "net", "r"],
      equity: ["curves", "cumulative"],
    };
    for (const def of perms.REPORT_PERMISSIONS) {
      const { view } = await guestView({ resourceType: "report", resourceId: null, report, permissions: without("report", def.key) });
      if (view?.kind !== "report") throw new Error("expected a report view");
      // The equity curve is its own category (cumulative P&L), so P&L and statistics are checked on the report figures.
      const json = def.key === "equity" ? JSON.stringify(view) : JSON.stringify(view.report);
      for (const key of fields[def.key]) expect(json).not.toContain(`"${key}":`);
      if (def.key === "pnl") expect(json).not.toContain("187.17");
      if (def.key === "equity") expect("curves" in view).toBe(false);
      const page = html(view);
      if (def.key === "pnl") expect(page).not.toContain("Net P&amp;L");
      if (def.key === "equity") expect(page).not.toContain("Equity curve");
      if (def.key === "stats") expect(page).not.toContain("Highlights");
    }
  });

  it("report with the equity curve but without P&L: the curve is in R and carries no money", async () => {
    const report = { scope: "forex", from: monthStart, to: monthEnd };
    const { view } = await guestView({ resourceType: "report", resourceId: null, report, permissions: without("report", "pnl") });
    if (view?.kind !== "report") throw new Error("expected a report view");
    const json = JSON.stringify(view);
    expect(json).not.toContain("187.17");
    for (const c of view.curves ?? []) expect(c.currency).toBe("R");
  });

  it("legacy shares (permissions {}) show exactly what they showed before", async () => {
    const s = dbmod.schema;
    for (const [includeNotes, includeMedia] of [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ] as const) {
      const created = await share({ includeNotes, includeMedia });
      await dbmod.db().update(s.shares).set({ permissions: {}, includeNotes, includeMedia }).where(orm.eq(s.shares.id, created.id));
      const token = await enter(created.publicId);
      const guest = (await svc.resolveGuestShare(created.publicId, token))!;
      expect(guest.permissions).toEqual({});
      const view = await proj.loadShareView(guest);
      if (view?.kind !== "trade") throw new Error("expected a trade view");
      const json = JSON.stringify(view);
      // Always shown before: every trade field.
      for (const category of ["execution", "prices", "size", "risk", "pnl", "psychology", "discipline", "executionRating"]) {
        for (const key of TRADE_CATEGORY_FIELDS[category].keys) expect(json).toContain(`"${key}":`);
      }
      expect(view.trade.strategies).toEqual([M("STRATEGY")]);
      // Notes (thesis, reasoning, notes, lesson, mistakes) only with includeNotes.
      for (const marker of [M("THESIS"), M("ENTRY-REASON"), M("EXIT-REASON"), M("NOTE"), M("LESSON"), M("MISTAKE")]) expect(json.includes(marker)).toBe(includeNotes);
      // Every screenshot only with includeMedia.
      for (const kind of KINDS) {
        expect(json.includes(mediaByKind[kind])).toBe(includeMedia);
        expect((await getMedia(created.publicId, mediaByKind[kind], token)).status).toBe(includeMedia ? 200 : 404);
      }
      expect(json).not.toContain(SECRET_PRIVATE);
      const listed = (await svc.listShares()).find((x) => x.id === created.id)!;
      expect(listed.permissions).toEqual(perms.legacyPermissions("trade", { includeNotes, includeMedia }));
    }

    // Legacy review and report shares: everything, as before.
    for (const input of [
      { resourceType: "weekly_review" as const, resourceId: weeklyId },
      { resourceType: "report" as const, resourceId: null, report: { scope: "forex", from: monthStart, to: monthEnd } },
    ]) {
      const created = await share(input);
      await dbmod.db().update(s.shares).set({ permissions: {} }).where(orm.eq(s.shares.id, created.id));
      const token = await enter(created.publicId);
      const legacy = JSON.stringify(await proj.loadShareView((await svc.resolveGuestShare(created.publicId, token))!));
      const full = JSON.stringify(
        await proj.projectShare(
          { resourceType: input.resourceType, resourceId: input.resourceId, params: input.resourceType === "report" ? input.report : {}, title: "A trade", mediaUrl: (id) => id },
          perms.presetPermissions(input.resourceType, "full"),
        ),
      );
      expect(legacy).toBe(full);
    }
  });

  it("new shares store explicit flags: Performance only by default, legacy switches when given", async () => {
    const s = dbmod.schema;
    const read = async (id: string) => (await dbmod.db().select({ p: s.shares.permissions }).from(s.shares).where(orm.eq(s.shares.id, id)))[0].p;
    const plain = await share();
    expect(await read(plain.id)).toEqual(perms.presetPermissions("trade", "performance"));
    const old = await share({ includeNotes: false, includeMedia: true });
    expect(await read(old.id)).toEqual(perms.legacyPermissions("trade", { includeNotes: false, includeMedia: true }));
    const custom = await share({ permissions: { pnl: true, privateNotes: true, bogus: true } as Record<string, boolean> });
    const stored = await read(custom.id);
    expect(stored).toEqual(perms.normalizePermissions("trade", { pnl: true }));
    expect(Object.keys(stored)).not.toContain("privateNotes");
  });

  it("editing permissions applies to an open guest session on its next request", async () => {
    const created = await share({ permissions: perms.presetPermissions("trade", "full") });
    const token = await enter(created.publicId);
    expect((await getMedia(created.publicId, mediaByKind.entry, token)).status).toBe(200);
    await svc.updateSharePermissions(created.id, perms.presetPermissions("trade", "performance"));
    expect((await getMedia(created.publicId, mediaByKind.entry, token)).status).toBe(404);
    const view = await proj.loadShareView((await svc.resolveGuestShare(created.publicId, token))!);
    expect(JSON.stringify(view)).not.toContain(M("NOTE"));
    const listed = (await svc.listShares()).find((x) => x.id === created.id)!;
    expect(listed.permissionSummary).toBe("Performance only");
  });

  it("guessed ids and other trades or reviews all give the same not-available result", async () => {
    const a = await share({ permissions: perms.presetPermissions("trade", "full") });
    const b = await share({ resourceId: tradeB, permissions: perms.presetPermissions("trade", "full") });
    const w = await share({ resourceType: "weekly_review", resourceId: weeklyId, permissions: perms.presetPermissions("weekly_review", "full") });
    const token = await enter(a.publicId);

    // Guessed share ids and tokens.
    const guessedPublicId = randomBytes(16).toString("base64url");
    expect(await svc.resolveGuestShare(guessedPublicId, token)).toBeNull();
    expect(await svc.shareEntrance(guessedPublicId)).toBeNull();
    expect(await svc.resolveGuestShare(a.publicId, randomBytes(32).toString("base64url"))).toBeNull();
    // A's session opens neither B nor the review.
    expect(await svc.resolveGuestShare(b.publicId, token)).toBeNull();
    expect(await svc.resolveGuestShare(w.publicId, token)).toBeNull();

    // Media: another trade's image, a guessed id, a malformed id, another share's path: all the same 404.
    const responses = [
      await getMedia(a.publicId, mediaB, token),
      await getMedia(a.publicId, randomUUID(), token),
      await getMedia(a.publicId, "not-a-uuid", token),
      await getMedia(b.publicId, mediaB, token),
      await getMedia(guessedPublicId, mediaByKind.entry, token),
      await getMedia(a.publicId, mediaByKind.entry, undefined),
    ];
    for (const r of responses) {
      expect(r.status).toBe(404);
      expect(await r.text()).toBe("Not found");
    }

    // A share whose trade was deleted (soft delete) is not available, like an unknown one.
    const gone = await share({ resourceId: tradeB, permissions: perms.presetPermissions("trade", "full") });
    const goneToken = await enter(gone.publicId);
    const s = dbmod.schema;
    await dbmod.db().update(s.tjTrades).set({ deletedAt: new Date() }).where(orm.eq(s.tjTrades.id, tradeB));
    try {
      const guest = (await svc.resolveGuestShare(gone.publicId, goneToken))!;
      expect(await proj.loadShareView(guest)).toBeNull();
      expect((await getMedia(gone.publicId, mediaB, goneToken)).status).toBe(404);
    } finally {
      await dbmod.db().update(s.tjTrades).set({ deletedAt: null }).where(orm.eq(s.tjTrades.id, tradeB));
    }

    // A review share bound to a weekly review never reads it as monthly, and vice versa.
    expect(await proj.projectShare({ resourceType: "monthly_review", resourceId: weeklyId, params: {}, title: "", mediaUrl: (x) => x }, perms.presetPermissions("monthly_review", "full"))).toBeNull();
    expect(await proj.projectShare({ resourceType: "trade", resourceId: randomUUID(), params: {}, title: "", mediaUrl: (x) => x }, perms.presetPermissions("trade", "full"))).toBeNull();
  });

  it("revoked and expired shares are refused, including with an open guest session", async () => {
    const s = dbmod.schema;
    const revoked = await share({ permissions: perms.presetPermissions("trade", "full") });
    const rToken = await enter(revoked.publicId);
    expect((await getMedia(revoked.publicId, mediaByKind.entry, rToken)).status).toBe(200);
    await svc.revokeShare(revoked.id);
    expect(await svc.resolveGuestShare(revoked.publicId, rToken)).toBeNull();
    expect((await getMedia(revoked.publicId, mediaByKind.entry, rToken)).status).toBe(404);
    expect(await svc.shareEntrance(revoked.publicId)).toBeNull();

    const expired = await share({ permissions: perms.presetPermissions("trade", "full") });
    const eToken = await enter(expired.publicId);
    expect(await svc.resolveGuestShare(expired.publicId, eToken)).not.toBeNull();
    await dbmod.db().update(s.shares).set({ expiresAt: new Date(Date.now() - 1000) }).where(orm.eq(s.shares.id, expired.id));
    expect(await svc.resolveGuestShare(expired.publicId, eToken)).toBeNull();
    expect((await getMedia(expired.publicId, mediaByKind.entry, eToken)).status).toBe(404);
    expect(await svc.shareEntrance(expired.publicId)).toBeNull();
  });

  it("private notes never appear under any combination of flags", async () => {
    const keyFlags = ["notes", "thesis", "strategy", "entryReason", "exitReason", "mistakes", "psychology"] as const;
    const rest = perms.TRADE_PERMISSIONS.map((d) => d.key).filter((k) => !(keyFlags as readonly string[]).includes(k));
    let checked = 0;
    for (const restOn of [true, false]) {
      for (let mask = 0; mask < 1 << keyFlags.length; mask++) {
        const flags: Record<string, boolean> = Object.fromEntries(rest.map((k) => [k, restOn]));
        keyFlags.forEach((k, i) => (flags[k] = !!(mask & (1 << i))));
        const view = await proj.projectTrade(tradeA, "t", flags, (id) => `/m/${id}`);
        const json = JSON.stringify(view);
        expect(json).not.toContain(SECRET_PRIVATE);
        expect(json).not.toContain('"privateNotes"');
        expect(html(view!)).not.toContain(SECRET_PRIVATE);
        checked++;
      }
    }
    expect(checked).toBe(256);
    // Not even when the stored flags try to name it.
    const created = await share({ permissions: { ...perms.presetPermissions("trade", "full"), privateNotes: true } as Record<string, boolean> });
    const token = await enter(created.publicId);
    expect(JSON.stringify(await proj.loadShareView((await svc.resolveGuestShare(created.publicId, token))!))).not.toContain(SECRET_PRIVATE);
  });
});
