/**
 * Trade persistence against a real PostgreSQL database: server-side
 * recomputation (never trusting client numbers), asset-class/phase/instrument
 * validation, fills averaging, strategy/tag links, lifecycle actions, and the
 * instrument/strategy/tag services. Skipped unless a test database is
 * configured (see tests/taxonomy.integration.test.ts).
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

describe.skipIf(!TEST_URL)("trading journal: trades (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let trades: typeof import("@/lib/journal/server/trades");
  let instruments: typeof import("@/lib/journal/server/instruments");
  let strategies: typeof import("@/lib/journal/server/strategies");
  let tags: typeof import("@/lib/journal/server/tags");
  let common: typeof import("@/lib/journal/server/common");

  let forexInstrument: Awaited<ReturnType<typeof instruments.ensureEurUsdInstrument>>;
  let cryptoInstrumentId: string;
  let forexAccountId: string;
  let forexPhaseId: string;
  let cryptoAccountId: string;
  const createdTradeIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdInstrumentIds: string[] = [];
  const createdStrategyIds: string[] = [];
  const createdTagIds: string[] = [];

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
    strategies = await import("@/lib/journal/server/strategies");
    tags = await import("@/lib/journal/server/tags");
    common = await import("@/lib/journal/server/common");

    forexInstrument = await instruments.ensureEurUsdInstrument();

    const cryptoInstrument = await instruments.createCryptoInstrument({
      symbol: `TESTUSDT-${crypto_suffix()}`,
      displayName: "Test perpetual",
      baseAsset: "TEST",
      quoteCurrency: "USDT",
      marketType: "perpetual",
      contractType: "linear",
      settlementCurrency: "USDT",
      contractSize: 1,
      pricePrecision: 2,
      quantityPrecision: 3,
      quantityUnit: "coins",
      makerFeeRate: 0.0002,
      takerFeeRate: 0.0005,
      notes: "",
      active: true,
    });
    cryptoInstrumentId = cryptoInstrument.id;
    createdInstrumentIds.push(cryptoInstrument.id);

    const [forexAccount] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `test-forex-${crypto_suffix()}`, nickname: "Test Forex", assetClass: "forex", currency: "USD", startingBalance: 100_000 })
      .returning();
    forexAccountId = forexAccount.id;
    createdAccountIds.push(forexAccount.id);

    const [phase] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccountPhases)
      .values({ accountId: forexAccountId, position: 1, name: "Phase 1", status: "active", startingBalance: 100_000 })
      .returning();
    forexPhaseId = phase.id;

    const [cryptoAccount] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `test-crypto-${crypto_suffix()}`, nickname: "Test Crypto", assetClass: "crypto", currency: "USDT", startingBalance: 10_000 })
      .returning();
    cryptoAccountId = cryptoAccount.id;
    createdAccountIds.push(cryptoAccount.id);
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    if (createdTradeIds.length) await dbmod.db().delete(dbmod.schema.tjTrades).where(inArray(dbmod.schema.tjTrades.id, createdTradeIds));
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjAccounts).where(inArray(dbmod.schema.tjAccounts.id, createdAccountIds));
    if (createdInstrumentIds.length) await dbmod.db().delete(dbmod.schema.tjInstruments).where(inArray(dbmod.schema.tjInstruments.id, createdInstrumentIds));
    if (createdStrategyIds.length) await dbmod.db().delete(dbmod.schema.tjStrategies).where(inArray(dbmod.schema.tjStrategies.id, createdStrategyIds));
    if (createdTagIds.length) await dbmod.db().delete(dbmod.schema.tjTags).where(inArray(dbmod.schema.tjTags.id, createdTagIds));
    await globalThis.__journalPool?.end();
  });

  function baseForexInput(overrides: Partial<Parameters<typeof trades.createForexTrade>[0]> = {}) {
    return {
      accountId: forexAccountId,
      phaseId: forexPhaseId,
      direction: "long" as const,
      status: "closed" as const,
      tradeDate: null,
      openedAt: "2026-01-05T09:00:00.000Z",
      closedAt: "2026-01-05T10:00:00.000Z",
      entryPrice: 1.085,
      exitPrice: 1.0875,
      stopLoss: 1.083,
      takeProfit: 1.09,
      quantity: 1,
      riskBasis: "stop_loss" as const,
      manualRisk: null,
      balanceAtEntry: 100_000,
      commission: 7,
      otherCosts: 0,
      pnlSource: "calculated" as const,
      manualGross: null,
      timeframe: "15m" as const,
      marketBias: "bullish",
      entryModel: "breakout",
      strategyIds: [],
      planFollowed: "yes" as const,
      followedRules: true,
      emotionBefore: "calm",
      emotionDuring: "calm",
      emotionAfter: "satisfied",
      executionRating: 4,
      disciplineRating: 5,
      mistakeTagIds: [],
      entryReason: "breakout",
      exitReason: "target hit",
      notes: "",
      lesson: "",
      privateNotes: "",
      mae: null,
      mfe: null,
      media: [],
      fills: [],
      thesis: "",
      instrumentId: forexInstrument.id,
      session: "auto" as const,
      swap: -1.5,
      quoteToAccountRate: null,
      ...overrides,
    };
  }

  it("recomputes every derived number server-side, ignoring anything the client sent for them", async () => {
    // A malicious/buggy client could try to send pre-computed numbers directly on
    // the input it controls (there is no field for grossPnl/netPnl/realizedR at
    // all — the type doesn't allow it), so this asserts the server's own math.
    const res = await trades.createForexTrade(baseForexInput());
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.grossPnl).toBe(250); // (1.0875 - 1.085) * 1 * 100000
    expect(detail?.trade.netPnl).toBe(241.5); // 250 - 7 commission - 1.5 swap
    expect(detail?.trade.realizedR).toBe(1.2075);
    expect(detail?.trade.initialRisk).toBe(200); // |1.085 - 1.083| * 1 * 100000
    expect(detail?.forex?.pips).toBe(25);
  });

  it("rejects a forex trade on a crypto account", async () => {
    await expect(trades.createForexTrade(baseForexInput({ accountId: cryptoAccountId }))).rejects.toThrow(/crypto/i);
  });

  it("rejects a phase that doesn't belong to the chosen account", async () => {
    const [otherAccount] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `test-other-${crypto_suffix()}`, nickname: "Other", assetClass: "forex", currency: "USD", startingBalance: 1000 })
      .returning();
    createdAccountIds.push(otherAccount.id);
    await expect(trades.createForexTrade(baseForexInput({ phaseId: forexPhaseId, accountId: otherAccount.id }))).rejects.toThrow(/phase/i);
  });

  it("requires an exit price or a manual P&L for a closed trade", async () => {
    await expect(trades.createForexTrade(baseForexInput({ exitPrice: null, pnlSource: "calculated" }))).rejects.toThrow(/exit/i);
  });

  it("accepts a closed trade with no exit price when using the broker's P&L", async () => {
    const res = await trades.createForexTrade(baseForexInput({ exitPrice: null, pnlSource: "manual", manualGross: 300 }));
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.grossPnl).toBe(300);
  });

  it("rejects a close time before the open time", async () => {
    await expect(trades.createForexTrade(baseForexInput({ closedAt: "2026-01-05T08:00:00.000Z" }))).rejects.toThrow(/close/i);
  });

  it("averages partial fills into the entry/exit price and quantity", async () => {
    const res = await trades.createForexTrade(
      baseForexInput({
        entryPrice: 1,
        exitPrice: 1,
        quantity: 1,
        fills: [
          { side: "entry", executedAt: "2026-01-05T09:00:00.000Z", price: 1.08, quantity: 0.5, fee: 0, note: "" },
          { side: "entry", executedAt: "2026-01-05T09:05:00.000Z", price: 1.09, quantity: 0.5, fee: 0, note: "" },
          { side: "exit", executedAt: "2026-01-05T10:00:00.000Z", price: 1.1, quantity: 1, fee: 0, note: "" },
        ],
      }),
    );
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.entryPrice).toBe(1.085); // (1.08*0.5 + 1.09*0.5) / 1
    expect(detail?.trade.exitPrice).toBe(1.1);
    expect(detail?.trade.quantity).toBe(1);
    expect(detail?.executions).toHaveLength(3);
  });

  it("links strategies and mistake tags, and lets them be renamed without touching the trade", async () => {
    const strategy = await strategies.createStrategy({
      kind: "strategy",
      name: `Test strategy ${crypto_suffix()}`,
      description: "",
      assetClasses: ["forex", "crypto"],
      entryRules: "",
      checklist: [],
      timeframe: "",
      session: "",
      referenceMedia: [],
      notes: "",
      active: true,
    });
    createdStrategyIds.push(strategy.id);
    const tag = await tags.createMistakeTag({ name: `Test mistake ${crypto_suffix()}`, description: "", active: true });
    createdTagIds.push(tag.id);

    const res = await trades.createForexTrade(baseForexInput({ strategyIds: [strategy.id], mistakeTagIds: [tag.id] }));
    createdTradeIds.push(res.id);
    let detail = await trades.getTradeDetail(res.id);
    expect(detail?.strategyIds).toEqual([strategy.id]);
    expect(detail?.mistakeTagIds).toEqual([tag.id]);

    await strategies.updateStrategy(strategy.id, {
      kind: "strategy",
      name: "Renamed strategy",
      description: "",
      assetClasses: ["forex", "crypto"],
      entryRules: "",
      checklist: [],
      timeframe: "",
      session: "",
      referenceMedia: [],
      notes: "",
      active: true,
    });
    detail = await trades.getTradeDetail(res.id);
    expect(detail?.strategyIds).toEqual([strategy.id]); // link survives the rename, by id
  });

  it("duplicates a trade as a new draft with its own slug, dropping the external id", async () => {
    const res = await trades.createForexTrade(baseForexInput());
    createdTradeIds.push(res.id);
    const dup = await trades.duplicateTrade(res.id);
    createdTradeIds.push(dup.id);
    expect(dup.id).not.toBe(res.id);
    expect(dup.slug).not.toBe(res.slug);
    const detail = await trades.getTradeDetail(dup.id);
    expect(detail?.trade.publication).toBe("draft");
    expect(detail?.trade.externalId).toBeNull();
    expect(detail?.trade.netPnl).toBe((await trades.getTradeDetail(res.id))?.trade.netPnl);
  });

  it("walks the publish/unpublish/archive/restore lifecycle", async () => {
    const res = await trades.createForexTrade(baseForexInput());
    createdTradeIds.push(res.id);
    let detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.publication).toBe("draft");

    await trades.setTradePublication(res.id, "publish");
    detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.publication).toBe("published");
    expect(detail?.trade.publishedAt).not.toBeNull();

    await trades.setTradePublication(res.id, "unpublish");
    detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.publication).toBe("draft");

    await trades.setTradePublication(res.id, "archive");
    detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.publication).toBe("archived");

    await trades.setTradePublication(res.id, "restore");
    detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.publication).toBe("draft");
  });

  it("deletes a trade", async () => {
    const res = await trades.createForexTrade(baseForexInput());
    await trades.deleteTrade(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail).toBeNull();
  });

  it("lists forex trades with filters, pagination and totals", async () => {
    const a = await trades.createForexTrade(baseForexInput({ direction: "long" }));
    const b = await trades.createForexTrade(baseForexInput({ direction: "short", entryPrice: 1.1, exitPrice: 1.098, stopLoss: 1.103 }));
    createdTradeIds.push(a.id, b.id);
    const longOnly = await trades.listTrades({ assetClass: "forex", accountId: forexAccountId, direction: "long", pageSize: 50 });
    expect(longOnly.items.every((t) => t.direction === "long")).toBe(true);
    const all = await trades.listTrades({ assetClass: "forex", accountId: forexAccountId, pageSize: 50 });
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(all.totals.count).toBe(all.total);
  });

  /* ------------------------- Forex beyond EURUSD ------------------------- */

  it("creates a USDJPY pair and a trade on it end to end (account = base → ÷ price; pip 0.01)", async () => {
    const { and, eq } = await import("drizzle-orm");
    const [existing] = await dbmod
      .db()
      .select()
      .from(dbmod.schema.tjInstruments)
      .where(and(eq(dbmod.schema.tjInstruments.assetClass, "forex"), eq(dbmod.schema.tjInstruments.symbol, "USDJPY")))
      .limit(1);
    const spec = { contractSize: 100_000, pipSize: 0.01, tickSize: 0.001, pricePrecision: 3, quantityPrecision: 2, minQuantity: 0.01, commissionPerLot: null, notes: "", active: true };
    let usdjpyId: string;
    if (existing) {
      await instruments.updateForexInstrument(existing.id, spec);
      usdjpyId = existing.id;
    } else {
      const row = await instruments.createForexInstrument({ ...spec, symbol: "usdjpy", displayName: "", baseAsset: "usd", quoteCurrency: "jpy" });
      expect(row.symbol).toBe("USDJPY");
      expect(row.baseAsset).toBe("USD");
      expect(row.quoteCurrency).toBe("JPY");
      usdjpyId = row.id;
      createdInstrumentIds.push(row.id);
    }

    const res = await trades.createForexTrade(
      baseForexInput({
        instrumentId: usdjpyId,
        direction: "short",
        entryPrice: 155,
        exitPrice: 154.5,
        stopLoss: 155.4,
        takeProfit: 154,
        quantity: 1,
        commission: 0,
        swap: 0,
        thesis: "BoJ fade into Asia high",
      }),
    );
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail?.trade.instrumentId).toBe(usdjpyId);
    expect(detail?.trade.thesis).toBe("BoJ fade into Asia high");
    expect(detail?.forex?.pipSize).toBe(0.01);
    expect(detail?.forex?.pips).toBe(50);
    expect(detail?.forex?.pipValue).toBeCloseTo(1000 / 154.5, 6);
    expect(detail?.trade.grossPnl).toBeCloseTo(50_000 / 154.5, 6);
    expect(detail?.trade.initialRisk).toBeCloseTo(40_000 / 155.4, 6);
    expect(detail?.trade.conversion).toMatchObject({ from: "JPY", to: "USD" });
    expect(detail?.trade.session).toBe("london"); // 09:00 UTC in January

    const view = await trades.getTradeView(res.id);
    expect(view?.instrument.symbol).toBe("USDJPY");

    const listed = await trades.listTrades({ accountId: forexAccountId, instrumentId: usdjpyId });
    expect(listed.items.map((t) => t.id)).toContain(res.id);
    expect(listed.items.find((t) => t.id === res.id)?.assetClass).toBe("forex");
  });

  it("refuses a crypto instrument or an inactive pair for a forex trade, but keeps an inactive pair on edit", async () => {
    await expect(trades.createForexTrade(baseForexInput({ instrumentId: cryptoInstrumentId }))).rejects.toThrow(/Forex pair/);
    const base = `Q${String.fromCharCode(65 + Math.floor(Math.random() * 26))}${String.fromCharCode(65 + Math.floor(Math.random() * 26))}`;
    const row = await instruments.createForexInstrument({ symbol: `${base}USD`, displayName: "", baseAsset: base, quoteCurrency: "USD", contractSize: 100_000, pipSize: 0.0001, pricePrecision: 5, quantityPrecision: 2, notes: "", active: true });
    createdInstrumentIds.push(row.id);
    const res = await trades.createForexTrade(baseForexInput({ instrumentId: row.id }));
    createdTradeIds.push(res.id);
    await instruments.setForexInstrumentActive(row.id, false);
    await expect(trades.createForexTrade(baseForexInput({ instrumentId: row.id }))).rejects.toThrow(/inactive/);
    await expect(trades.updateForexTrade(res.id, baseForexInput({ instrumentId: row.id, notes: "edited" }))).resolves.toMatchObject({ id: res.id });
    await expect(instruments.deleteForexInstrument(row.id)).rejects.toThrow(common.JournalError);
  });

  it("validates Forex pairs: six letters, base ≠ quote, positive sizes, sensible precision", async () => {
    const ok = { displayName: "", contractSize: 100_000, pipSize: 0.0001, pricePrecision: 5, quantityPrecision: 2, notes: "", active: true };
    expect(() => instruments.validateForexPair({ ...ok, symbol: "EURUS", baseAsset: "EUR", quoteCurrency: "US" })).toThrow(/six letters/);
    expect(() => instruments.validateForexPair({ ...ok, symbol: "USDUSD", baseAsset: "USD", quoteCurrency: "USD" })).toThrow(/differ/);
    expect(() => instruments.validateForexPair({ ...ok, symbol: "GBPUSD", baseAsset: "GBP", quoteCurrency: "USD", contractSize: 0 })).toThrow(/contract size/);
    expect(() => instruments.validateForexPair({ ...ok, symbol: "GBPUSD", baseAsset: "GBP", quoteCurrency: "USD", pipSize: 0 })).toThrow(/pip size/);
    expect(() => instruments.validateForexPair({ ...ok, symbol: "GBPUSD", baseAsset: "GBP", quoteCurrency: "USD", pricePrecision: 2 })).toThrow(/decimals/);
    expect(() => instruments.validateForexPair({ ...ok, symbol: "GBPJPY", baseAsset: "GBP", quoteCurrency: "USD" })).toThrow(/GBPUSD/);
    expect(instruments.validateForexPair({ ...ok, symbol: "gbp/jpy", baseAsset: "gbp", quoteCurrency: "jpy", pipSize: 0.01, pricePrecision: 3 }).symbol).toBe("GBPJPY");
  });

  it("lists Forex and crypto trades together when no asset class is given", async () => {
    const f = await trades.createForexTrade(baseForexInput());
    const c = await trades.createCryptoTrade(baseCryptoInput());
    createdTradeIds.push(f.id, c.id);
    const all = await trades.listTrades({ pageSize: 200, from: "2026-01-05", to: "2026-01-06", sort: "date", sortDir: "asc" });
    const ids = all.items.map((t) => t.id);
    expect(ids).toContain(f.id);
    expect(ids).toContain(c.id);
    expect(new Set(all.items.map((t) => t.assetClass))).toEqual(new Set(["forex", "crypto"]));
    // Money is totalled per currency, never across them.
    expect(Object.keys(all.totals.netByCurrency)).toEqual(expect.arrayContaining(["USD", "USDT"]));
  });

  /* -------------------------------- Crypto --------------------------------- */

  function baseCryptoInput(overrides: Partial<Parameters<typeof trades.createCryptoTrade>[0]> = {}) {
    return {
      accountId: cryptoAccountId,
      phaseId: null,
      instrumentId: cryptoInstrumentId,
      direction: "long" as const,
      status: "closed" as const,
      tradeDate: null,
      openedAt: "2026-01-06T09:00:00.000Z",
      closedAt: "2026-01-06T10:00:00.000Z",
      entryPrice: 100,
      exitPrice: 110,
      stopLoss: 95,
      takeProfit: 120,
      quantity: 10,
      riskBasis: "stop_loss" as const,
      manualRisk: null,
      balanceAtEntry: 10_000,
      commission: 0,
      otherCosts: 0,
      pnlSource: "calculated" as const,
      manualGross: null,
      timeframe: "1h" as const,
      marketBias: "",
      entryModel: "",
      strategyIds: [],
      planFollowed: null,
      followedRules: null,
      emotionBefore: "",
      emotionDuring: "",
      emotionAfter: "",
      executionRating: null,
      disciplineRating: null,
      mistakeTagIds: [],
      entryReason: "",
      exitReason: "",
      notes: "",
      lesson: "",
      privateNotes: "",
      thesis: "",
      mae: null,
      mfe: null,
      media: [],
      fills: [],
      contractSize: null,
      leverage: 5,
      liquidationPrice: null,
      fees: null,
      makerFees: null,
      takerFees: null,
      entryLiquidity: "taker" as const,
      exitLiquidity: "taker" as const,
      funding: 0,
      settlementToAccountRate: null,
      ...overrides,
    };
  }

  it("computes crypto gross/net/margin from quantity × contract size and estimates fees from the instrument's rates", async () => {
    const res = await trades.createCryptoTrade(baseCryptoInput());
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    // (110 - 100) * 10 * 1 contract size = 100 gross
    expect(detail?.trade.grossPnl).toBe(100);
    // taker fee 0.05% on entry (100*10=1000) and exit (110*10=1100) notional = 0.5 + 0.55 = 1.05
    expect(detail?.trade.commission).toBeCloseTo(1.05, 6);
    expect(detail?.crypto?.marginUsed).toBe(200); // notional 1000 / leverage 5
    expect(detail?.crypto?.takerFees).toBeCloseTo(1.05, 6);
    expect(detail?.crypto?.makerFees).toBe(0);
  });

  it("rejects a crypto trade using a forex account", async () => {
    await expect(trades.createCryptoTrade(baseCryptoInput({ accountId: forexAccountId }))).rejects.toThrow(/forex/i);
  });

  it("stores the manual liquidation price as given, never estimating it", async () => {
    const res = await trades.createCryptoTrade(baseCryptoInput({ liquidationPrice: 88.5 }));
    createdTradeIds.push(res.id);
    const detail = await trades.getTradeDetail(res.id);
    expect(detail?.crypto?.liquidationPrice).toBe(88.5);
  });

  /* ------------------------------ Instruments -------------------------------- */

  it("ensureEurUsdInstrument is idempotent", async () => {
    const again = await instruments.ensureEurUsdInstrument();
    expect(again.id).toBe(forexInstrument.id);
  });

  it("blocks deleting a crypto instrument that a trade uses, but allows deactivating it", async () => {
    const res = await trades.createCryptoTrade(baseCryptoInput());
    createdTradeIds.push(res.id);
    await expect(instruments.deleteCryptoInstrument(cryptoInstrumentId)).rejects.toThrow(common.JournalError);
    await instruments.setCryptoInstrumentActive(cryptoInstrumentId, false);
    const refreshed = await instruments.listCryptoInstruments();
    expect(refreshed.find((i) => i.id === cryptoInstrumentId)?.active).toBe(false);
    await instruments.setCryptoInstrumentActive(cryptoInstrumentId, true);
  });

  /* ------------------------------ Strategies & tags -------------------------------- */

  it("reports strategy performance stats from closed trades", async () => {
    const strategy = await strategies.createStrategy({
      kind: "strategy",
      name: `Stats strategy ${crypto_suffix()}`,
      description: "",
      assetClasses: ["forex"],
      entryRules: "",
      checklist: [],
      timeframe: "",
      session: "",
      referenceMedia: [],
      notes: "",
      active: true,
    });
    createdStrategyIds.push(strategy.id);
    const res = await trades.createForexTrade(baseForexInput({ strategyIds: [strategy.id] }));
    createdTradeIds.push(res.id);
    const stats = await strategies.strategyStats(strategy.id);
    expect(stats.trades).toBe(1);
    expect(stats.netByCurrency.USD).toBeCloseTo(241.5, 2);
  });

  it("reports mistake tag stats (trade count and net impact)", async () => {
    const tag = await tags.createMistakeTag({ name: `Stats mistake ${crypto_suffix()}`, description: "", active: true });
    createdTagIds.push(tag.id);
    const res = await trades.createForexTrade(baseForexInput({ mistakeTagIds: [tag.id] }));
    createdTradeIds.push(res.id);
    const stats = await tags.mistakeTagStats(tag.id);
    expect(stats.trades).toBe(1);
    expect(stats.netByCurrency.USD).toBeCloseTo(241.5, 2);
  });

  it("blocks deleting a mistake tag that's used by a trade", async () => {
    const tag = await tags.createMistakeTag({ name: `Blocked mistake ${crypto_suffix()}`, description: "", active: true });
    createdTagIds.push(tag.id);
    const res = await trades.createForexTrade(baseForexInput({ mistakeTagIds: [tag.id] }));
    createdTradeIds.push(res.id);
    await expect(tags.deleteMistakeTag(tag.id)).rejects.toThrow(common.JournalError);
  });
});

function crypto_suffix(): string {
  return Math.random().toString(36).slice(2, 10);
}
