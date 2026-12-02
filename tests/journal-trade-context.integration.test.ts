/**
 * Trade context fields against a real PostgreSQL database (journal_test):
 * entry models, context timeframes, confluences and the size as typed are
 * stored and read back on every path; analytics group and filter by entry
 * model and confluence (a trade counts once in each group it belongs to);
 * search finds them; and an instrument's contract-size fix recalculates
 * only its OPEN trades. Unique suffixes; everything created is removed.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

const suffix = () => Math.random().toString(36).slice(2, 8);

describe.skipIf(!TEST_URL)("trading journal: trade context fields (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let trades: typeof import("@/lib/journal/server/trades");
  let instruments: typeof import("@/lib/journal/server/instruments");
  let analytics: typeof import("@/lib/journal/server/analytics");
  let facts: typeof import("@/lib/journal/server/facts");
  let search: typeof import("@/lib/journal/server/search");
  let tradeInput: typeof import("@/lib/journal/trade-input");

  const run = suffix();
  let instrumentId: string;
  let coinInstrumentId: string;
  let accountId: string;
  const createdTradeIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdInstrumentIds: string[] = [];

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
    trades = await import("@/lib/journal/server/trades");
    instruments = await import("@/lib/journal/server/instruments");
    analytics = await import("@/lib/journal/server/analytics");
    facts = await import("@/lib/journal/server/facts");
    search = await import("@/lib/journal/server/search");
    tradeInput = await import("@/lib/journal/trade-input");

    const spec = {
      displayName: "Test perpetual",
      quoteCurrency: "USDT",
      marketType: "perpetual" as const,
      contractType: "linear" as const,
      settlementCurrency: "USDT",
      pricePrecision: 2,
      quantityPrecision: 3,
      quantityUnit: "coins" as const,
      makerFeeRate: 0.0002,
      takerFeeRate: 0.0005,
      notes: "",
      active: true,
    };
    const inst = await instruments.createCryptoInstrument({ ...spec, symbol: `CTXUSDT-${run}`, baseAsset: "CTX", contractSize: 1 });
    instrumentId = inst.id;
    createdInstrumentIds.push(inst.id);
    // Mis-configured on purpose: a coin-sized instrument with contract size 0.01.
    const coin = await instruments.createCryptoInstrument({ ...spec, symbol: `COINUSDT-${run}`, baseAsset: "COIN", contractSize: 0.01 });
    coinInstrumentId = coin.id;
    createdInstrumentIds.push(coin.id);

    const [account] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `test-ctx-${run}`, nickname: `Context ${run}`, assetClass: "crypto", currency: "USDT", startingBalance: 10_000 })
      .returning();
    accountId = account.id;
    createdAccountIds.push(account.id);
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    if (createdTradeIds.length) await dbmod.db().delete(dbmod.schema.tjTrades).where(inArray(dbmod.schema.tjTrades.id, createdTradeIds));
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjAccounts).where(inArray(dbmod.schema.tjAccounts.id, createdAccountIds));
    if (createdInstrumentIds.length) await dbmod.db().delete(dbmod.schema.tjInstruments).where(inArray(dbmod.schema.tjInstruments.id, createdInstrumentIds));
    await globalThis.__journalPool?.end();
  });

  /** A trade the way the form sends it: through the zod schema, so defaults and dedupe apply. */
  function cryptoInput(extra: Record<string, unknown> = {}) {
    return tradeInput.cryptoTradeInputSchema.parse({
      accountId,
      instrumentId,
      direction: "long",
      status: "closed",
      openedAt: "2026-02-02T09:00:00.000Z",
      closedAt: "2026-02-02T11:00:00.000Z",
      entryPrice: 60_000,
      exitPrice: 61_000,
      stopLoss: 59_000,
      quantity: 0.1,
      balanceAtEntry: 10_000,
      leverage: 10,
      makerFees: 0,
      takerFees: 0,
      ...extra,
    });
  }
  async function create(extra: Record<string, unknown> = {}) {
    const res = await trades.createCryptoTrade(cryptoInput(extra));
    createdTradeIds.push(res.id);
    return res;
  }

  it("stores the lists and the typed size, and returns them from the detail and the list", async () => {
    const res = await create({
      entryModels: ["OTE", "ote", "Liquidity sweep"],
      analysisTimeframes: ["4h", "1D"],
      confluences: ["FVG", "SMT"],
      // Deliberately inconsistent with quantity: it is display-only and must not change any figure.
      sizeInput: { unit: "quote", amount: 654.91, currency: "$", price: 59_235.47 },
    });
    const detail = await trades.getTradeDetail(res.id);
    expect(detail!.trade.entryModels).toEqual(["OTE", "Liquidity sweep"]);
    expect(detail!.trade.entryModel).toBe("OTE");
    expect(detail!.trade.analysisTimeframes).toEqual(["4h", "1D"]);
    expect(detail!.trade.confluences).toEqual(["FVG", "SMT"]);
    expect(detail!.trade.sizeInput).toEqual({ unit: "quote", amount: 654.91, currency: "USD", price: 59_235.47 });
    // quantity stays authoritative: 0.1 × 1000 = +100 gross, margin 0.1 × 60,000 ÷ 10.
    expect(detail!.trade.quantity).toBe(0.1);
    expect(detail!.trade.grossPnl).toBe(100);
    expect(detail!.crypto!.marginUsed).toBe(600);

    const list = await trades.listTrades({ accountId, entryModel: "Liquidity sweep" });
    const row = list.items.find((t) => t.id === res.id);
    expect(row).toMatchObject({ entryModels: ["OTE", "Liquidity sweep"], confluences: ["FVG", "SMT"], analysisTimeframes: ["4h", "1D"] });
    expect(row!.sizeInput?.amount).toBe(654.91);
    expect((await trades.listTrades({ accountId, confluence: "SMT" })).items.map((t) => t.id)).toContain(res.id);
    expect((await trades.listTrades({ accountId, confluence: "Order block" })).items.map((t) => t.id)).not.toContain(res.id);
    expect((await trades.listTrades({ accountId, q: "liquidity SW" })).items.map((t) => t.id)).toContain(res.id);
  });

  it("edits replace the lists; a legacy entryModel alone becomes a one-item list; duplicates copy them", async () => {
    const legacy = await create({ entryModel: "Breakout" });
    let d = await trades.getTradeDetail(legacy.id);
    expect(d!.trade.entryModels).toEqual(["Breakout"]);
    expect(d!.trade.entryModel).toBe("Breakout");

    await trades.updateCryptoTrade(legacy.id, cryptoInput({ entryModel: "", entryModels: ["MSS"], confluences: ["Order block"], sizeInput: null }));
    d = await trades.getTradeDetail(legacy.id);
    expect(d!.trade.entryModels).toEqual(["MSS"]);
    expect(d!.trade.entryModel).toBe("MSS");
    expect(d!.trade.confluences).toEqual(["Order block"]);
    expect(d!.trade.sizeInput).toBeNull();

    const copy = await trades.duplicateTrade(legacy.id);
    createdTradeIds.push(copy.id);
    const c = await trades.getTradeDetail(copy.id);
    expect(c!.trade).toMatchObject({ entryModels: ["MSS"], confluences: ["Order block"], entryModel: "MSS" });
  });

  it("search finds a trade by its entry model or confluence", async () => {
    const tag = `Conf${run}`;
    const res = await create({ confluences: [tag], entryModels: [`Model${run}`] });
    const byConfluence = await search.searchJournal(tag);
    expect(byConfluence.map((r) => r.id)).toContain(res.id);
    expect(byConfluence.find((r) => r.id === res.id)?.snippet).toMatch(new RegExp(tag));
    expect((await search.searchJournal(`model${run}`)).map((r) => r.id)).toContain(res.id);
  });

  describe("analytics by entry model and confluence", () => {
    let account2: string;
    beforeAll(async () => {
      const [acc] = await dbmod
        .db()
        .insert(dbmod.schema.tjAccounts)
        .values({ slug: `test-ctx-an-${run}`, nickname: `Context analytics ${run}`, assetClass: "crypto", currency: "USDT", startingBalance: 10_000 })
        .returning();
      account2 = acc.id;
      createdAccountIds.push(acc.id);
      // Win +100 (OTE + MSS, FVG), loss −50 (OTE, FVG + SMT), win +200 (MSS, none).
      const mk = async (exitPrice: number, entryModels: string[], confluences: string[], day: number) => {
        const res = await trades.createCryptoTrade(
          cryptoInput({ accountId: account2, exitPrice, entryModels, confluences, openedAt: `2026-02-0${day}T09:00:00.000Z`, closedAt: `2026-02-0${day}T11:00:00.000Z` }),
        );
        createdTradeIds.push(res.id);
      };
      await mk(61_000, ["OTE", "MSS"], ["FVG"], 3);
      await mk(59_500, ["OTE"], ["FVG", "SMT"], 4);
      await mk(62_000, ["MSS"], [], 5);
    });

    it("counts a trade once in each group it belongs to, and leaves the totals unchanged", async () => {
      const report = await analytics.loadAnalytics("crypto", { accountId: account2 });
      expect(report.tradesConsidered).toBe(3);
      const block = report.currencies[0];
      expect(block.summary.trades).toBe(3);
      expect(block.summary.net).toBe(250);
      const em = Object.fromEntries(block.byEntryModel.map((g) => [g.key, { trades: g.summary.trades, net: g.summary.net }]));
      expect(em).toEqual({ OTE: { trades: 2, net: 50 }, MSS: { trades: 2, net: 300 } });
      const cf = Object.fromEntries(block.byConfluence.map((g) => [g.key, { trades: g.summary.trades, net: g.summary.net }]));
      expect(cf).toEqual({ FVG: { trades: 2, net: 50 }, SMT: { trades: 1, net: -50 } });
      // Rows can add up to more than the total: that is the multi-membership the page labels.
      expect(block.byEntryModel.reduce((s, g) => s + g.summary.trades, 0)).toBe(4);
    });

    it("filters by entry model and confluence with jsonb containment", async () => {
      const ote = await facts.loadTradeFacts({ accountIds: [account2], entryModel: "OTE" });
      expect(ote).toHaveLength(2);
      expect(ote.every((t) => t.entryModels.includes("OTE"))).toBe(true);
      const smt = await facts.loadTradeFacts({ accountIds: [account2], confluence: "SMT" });
      expect(smt.map((t) => t.net)).toEqual([-50]);
      // A value with JSON or LIKE characters is a bound parameter, matched literally.
      expect(await facts.loadTradeFacts({ accountIds: [account2], entryModel: `"]' or 1=1 --` })).toHaveLength(0);
      const filtered = await analytics.loadAnalytics("crypto", { accountId: account2, entryModel: "MSS", confluence: "FVG" });
      expect(filtered.tradesConsidered).toBe(1);
      const options = await analytics.loadFilterOptions("crypto");
      expect(options.entryModels).toEqual(expect.arrayContaining(["OTE", "MSS"]));
      expect(options.confluences).toEqual(expect.arrayContaining(["FVG", "SMT"]));
    });
  });

  describe("instrument contract-size fix", () => {
    let openA: string;
    let openB: string;
    let closed: string;
    let byValue: string;
    let byRisk: string;
    const coinTrade = (status: "open" | "closed", day: number) =>
      cryptoInput({
        instrumentId: coinInstrumentId,
        status,
        exitPrice: status === "closed" ? 61_000 : null,
        closedAt: status === "closed" ? `2026-03-0${day}T11:00:00.000Z` : null,
        openedAt: `2026-03-0${day}T09:00:00.000Z`,
        quantity: 0.5,
      });

    beforeAll(async () => {
      for (const [status, day] of [["open", 1], ["open", 2], ["closed", 3]] as const) {
        const res = await trades.createCryptoTrade(coinTrade(status, day));
        createdTradeIds.push(res.id);
        if (status === "closed") closed = res.id;
        else if (day === 1) openA = res.id;
        else openB = res.id;
      }
      // Sized by value: 654.91 USD at 60,000 with contract size 0.01 → 1.091517 "units".
      const valued = await trades.createCryptoTrade({
        ...coinTrade("open", 4),
        quantity: 1.091517,
        sizeInput: { unit: "quote", amount: 654.91, currency: "USD", price: 60_000 },
      });
      createdTradeIds.push(valued.id);
      byValue = valued.id;
      // Sized from 20 USD risk: |60,000 − 59,000| × 0.01 per unit → 2 units.
      const risked = await trades.createCryptoTrade({
        ...coinTrade("open", 5),
        quantity: 2,
        sizeInput: { unit: "risk", amount: 20, currency: "USD", price: 60_000 },
      });
      createdTradeIds.push(risked.id);
      byRisk = risked.id;
      // With 0.01, margin is 100× too small: 0.5 × 0.01 × 60,000 ÷ 10 = 30.
      expect((await trades.getTradeDetail(openA))!.crypto!.marginUsed).toBe(30);
      const { eq } = await import("drizzle-orm");
      await dbmod.db().update(dbmod.schema.tjInstruments).set({ contractSize: 1 }).where(eq(dbmod.schema.tjInstruments.id, coinInstrumentId));
    });

    it("an edit of an open trade re-reads the instrument's current contract size", async () => {
      const before = await trades.getTradeDetail(openB);
      // The edit form sends back the trade's stored snapshot (0.01).
      await trades.updateCryptoTrade(openB, { ...coinTrade("open", 2), contractSize: before!.crypto!.contractSize });
      const after = await trades.getTradeDetail(openB);
      expect(after!.crypto!.contractSize).toBe(1);
      expect(after!.crypto!.marginUsed).toBe(3000);
    });

    it("recalculates only open trades, in one go, and reports how many changed", async () => {
      const closedBefore = await trades.getTradeDetail(closed);
      const result = await trades.recalculateOpenTradesForInstrument(coinInstrumentId);
      expect(result).toMatchObject({ openTrades: 4, changed: 3, closedUntouched: 1, contractSize: 1, rederivedFromValue: 2 });

      // Sized from risk: units scale by old ÷ new contract size, so the risk at the stop stays 20.
      const k = await trades.getTradeDetail(byRisk);
      expect(k!.trade.quantity).toBeCloseTo(0.02, 6);
      expect(Math.abs(60_000 - 59_000) * k!.trade.quantity * k!.crypto!.contractSize).toBeCloseTo(20, 6);

      // Typed as 654.91 USD: the unit count is re-derived so the position keeps its value (0.0109 BTC, not 1.09 BTC).
      const v = await trades.getTradeDetail(byValue);
      expect(v!.trade.quantity).toBeCloseTo(654.91 / 60_000, 3); // rounded to the instrument's quantity precision
      expect(Math.abs(v!.trade.quantity * v!.crypto!.contractSize * 60_000 - 654.91)).toBeLessThan(60); // ≈ same value, not 100× it

      const a = await trades.getTradeDetail(openA);
      expect(a!.crypto!.contractSize).toBe(1);
      expect(a!.crypto!.marginUsed).toBe(3000);
      expect(a!.trade.initialRisk).toBe(500); // 0.5 × 1 × (60,000 − 59,000)

      const c = await trades.getTradeDetail(closed);
      expect(c!.crypto!.contractSize).toBe(0.01);
      expect(c!.crypto!.marginUsed).toBe(closedBefore!.crypto!.marginUsed);
      expect(c!.trade.netPnl).toBe(closedBefore!.trade.netPnl);
      expect(c!.trade.updatedAt.getTime()).toBe(closedBefore!.trade.updatedAt.getTime());

      // A second run finds nothing left to change.
      expect(await trades.recalculateOpenTradesForInstrument(coinInstrumentId)).toMatchObject({ openTrades: 4, changed: 0 });
    });
  });
});
