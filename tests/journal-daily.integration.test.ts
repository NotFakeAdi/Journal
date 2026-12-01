/**
 * Daily journal persistence against a real PostgreSQL database: one entry per
 * asset class per day (separate rows for the same date), the Journal-added
 * fields (htfBias, liquidityObjectives) round-trip, and the day's trades/
 * summary reconcile with trades created for that date. Skipped unless a test
 * database is configured (see tests/journal-trades.integration.test.ts).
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

function suffix() {
  return crypto.randomUUID().slice(0, 8);
}

describe.skipIf(!TEST_URL)("trading journal: daily journal (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let daily: typeof import("@/lib/journal/server/daily");
  let trades: typeof import("@/lib/journal/server/trades");
  let instruments: typeof import("@/lib/journal/server/instruments");

  let forexAccountId: string;
  let forexPhaseId: string;
  let cryptoAccountId: string;
  let cryptoInstrumentId: string;
  const createdJournalIds: string[] = [];
  const createdTradeIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdInstrumentIds: string[] = [];
  const DATE = `2026-05-${10 + Math.floor(Math.random() * 9)}`; // a date distinct per run, within a stable month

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
    daily = await import("@/lib/journal/server/daily");
    trades = await import("@/lib/journal/server/trades");
    instruments = await import("@/lib/journal/server/instruments");

    await instruments.ensureEurUsdInstrument();

    const cryptoInstrument = await instruments.createCryptoInstrument({
      symbol: `TESTUSDT-${suffix()}`,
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
      .values({ slug: `test-daily-forex-${suffix()}`, nickname: "Test Daily Forex", assetClass: "forex", currency: "USD", startingBalance: 100_000 })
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
      .values({ slug: `test-daily-crypto-${suffix()}`, nickname: "Test Daily Crypto", assetClass: "crypto", currency: "USDT", startingBalance: 10_000 })
      .returning();
    cryptoAccountId = cryptoAccount.id;
    createdAccountIds.push(cryptoAccount.id);
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    if (createdJournalIds.length) await dbmod.db().delete(dbmod.schema.tjDailyJournals).where(inArray(dbmod.schema.tjDailyJournals.id, createdJournalIds));
    if (createdTradeIds.length) await dbmod.db().delete(dbmod.schema.tjTrades).where(inArray(dbmod.schema.tjTrades.id, createdTradeIds));
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjAccounts).where(inArray(dbmod.schema.tjAccounts.id, createdAccountIds));
    if (createdInstrumentIds.length) await dbmod.db().delete(dbmod.schema.tjInstruments).where(inArray(dbmod.schema.tjInstruments.id, createdInstrumentIds));
    await globalThis.__journalPool?.end();
  });

  async function upsertJournal(assetClass: "forex" | "crypto", overrides: Partial<typeof dbmod.schema.tjDailyJournals.$inferInsert> = {}) {
    const values = {
      assetClass,
      journalDate: DATE,
      marketOutlook: "Range-bound, waiting for London open",
      htfBias: "Bullish on the daily",
      liquidityObjectives: "Draw on old daily high",
      publication: "private" as const,
      ...overrides,
    };
    const [row] = await dbmod
      .db()
      .insert(dbmod.schema.tjDailyJournals)
      .values(values)
      .onConflictDoUpdate({
        target: [dbmod.schema.tjDailyJournals.assetClass, dbmod.schema.tjDailyJournals.journalDate],
        set: values,
      })
      .returning();
    createdJournalIds.push(row.id);
    return row;
  }

  it("keeps separate rows for forex and crypto on the same date", async () => {
    const forexRow = await upsertJournal("forex", { marketOutlook: "Forex outlook for the day" });
    const cryptoRow = await upsertJournal("crypto", { marketOutlook: "Crypto outlook for the day" });

    expect(forexRow.id).not.toBe(cryptoRow.id);
    expect(forexRow.journalDate).toBe(DATE);
    expect(cryptoRow.journalDate).toBe(DATE);

    const forexFetched = await daily.getDailyJournalRow("forex", DATE);
    const cryptoFetched = await daily.getDailyJournalRow("crypto", DATE);
    expect(forexFetched?.marketOutlook).toBe("Forex outlook for the day");
    expect(cryptoFetched?.marketOutlook).toBe("Crypto outlook for the day");
  });

  it("persists the Journal-added fields (htfBias, liquidityObjectives)", async () => {
    await upsertJournal("forex", { htfBias: "Bearish below the weekly open", liquidityObjectives: "Sweep Asia low, then reverse for NY" });
    const row = await daily.getDailyJournalRow("forex", DATE);
    expect(row?.htfBias).toBe("Bearish below the weekly open");
    expect(row?.liquidityObjectives).toBe("Sweep Asia low, then reverse for NY");
  });

  it("is unique per asset class + date: a second write to the same day updates, not duplicates", async () => {
    await upsertJournal("forex", { reflection: "First write" });
    await upsertJournal("forex", { reflection: "Second write" });
    const { and, eq } = await import("drizzle-orm");
    const rows = await dbmod
      .db()
      .select()
      .from(dbmod.schema.tjDailyJournals)
      .where(and(eq(dbmod.schema.tjDailyJournals.assetClass, "forex"), eq(dbmod.schema.tjDailyJournals.journalDate, DATE)));
    expect(rows).toHaveLength(1);
    expect(rows[0].reflection).toBe("Second write");
  });

  it("reconciles the day's trades and summary with trades created for that date", async () => {
    await upsertJournal("forex");

    const openedAt = `${DATE}T09:00:00.000Z`;
    const closedAt = `${DATE}T10:00:00.000Z`;
    const win = await trades.createForexTrade({
      accountId: forexAccountId,
      phaseId: forexPhaseId,
      direction: "long",
      status: "closed",
      tradeDate: null,
      openedAt,
      closedAt,
      entryPrice: 1.085,
      exitPrice: 1.0875,
      stopLoss: 1.083,
      takeProfit: 1.09,
      quantity: 1,
      riskBasis: "stop_loss",
      manualRisk: null,
      balanceAtEntry: 100_000,
      commission: 0,
      otherCosts: 0,
      pnlSource: "calculated",
      manualGross: null,
      timeframe: "15m",
      marketBias: "",
      entryModel: "",
      thesis: "",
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
      mae: null,
      mfe: null,
      media: [],
      fills: [],
      session: "auto",
      swap: 0,
      quoteToAccountRate: null,
    });
    createdTradeIds.push(win.id);

    const loss = await trades.createForexTrade({
      accountId: forexAccountId,
      phaseId: forexPhaseId,
      direction: "short",
      status: "closed",
      tradeDate: null,
      openedAt,
      closedAt,
      entryPrice: 1.09,
      exitPrice: 1.0915,
      stopLoss: 1.093,
      takeProfit: 1.085,
      quantity: 1,
      riskBasis: "stop_loss",
      manualRisk: null,
      balanceAtEntry: 100_000,
      commission: 0,
      otherCosts: 0,
      pnlSource: "calculated",
      manualGross: null,
      timeframe: "15m",
      marketBias: "",
      entryModel: "",
      thesis: "",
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
      mae: null,
      mfe: null,
      media: [],
      fills: [],
      session: "auto",
      swap: 0,
      quoteToAccountRate: null,
    });
    createdTradeIds.push(loss.id);

    const data = await daily.getDailyEditorData("forex", DATE);
    expect(data.trades).toHaveLength(2);
    expect(data.wins).toBe(1);
    expect(data.losses).toBe(1);
    expect(data.breakevens).toBe(0);
    // win: (1.0875-1.085)*1*100000 = 250; loss: (1.09-1.0915)*1*100000 = -150 (short)
    expect(data.netByCurrency.USD).toBeCloseTo(100, 2);

    // A crypto trade on the same date must never show up in the forex day.
    const cryptoTrade = await trades.createCryptoTrade({
      accountId: cryptoAccountId,
      phaseId: null,
      instrumentId: cryptoInstrumentId,
      direction: "long",
      status: "closed",
      tradeDate: null,
      openedAt,
      closedAt,
      entryPrice: 100,
      exitPrice: 110,
      stopLoss: 95,
      takeProfit: 120,
      quantity: 1,
      riskBasis: "stop_loss",
      manualRisk: null,
      balanceAtEntry: 10_000,
      commission: 0,
      otherCosts: 0,
      pnlSource: "calculated",
      manualGross: null,
      timeframe: "1h",
      marketBias: "",
      entryModel: "",
      thesis: "",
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
      mae: null,
      mfe: null,
      media: [],
      fills: [],
      contractSize: null,
      leverage: null,
      liquidationPrice: null,
      fees: null,
      makerFees: null,
      takerFees: null,
      entryLiquidity: "taker",
      exitLiquidity: "taker",
      funding: 0,
      settlementToAccountRate: null,
    });
    createdTradeIds.push(cryptoTrade.id);

    const forexDataAfter = await daily.getDailyEditorData("forex", DATE);
    expect(forexDataAfter.trades).toHaveLength(2);
    const cryptoData = await daily.getDailyEditorData("crypto", DATE);
    expect(cryptoData.trades).toHaveLength(1);
  });

  it("lists journals filtered by asset class and finds adjacent dates", async () => {
    await upsertJournal("forex");
    const list = await daily.listDailyJournals({ assetClass: "forex" });
    expect(list.some((r) => r.journalDate === DATE && r.assetClass === "forex")).toBe(true);

    const nextDay = new Date(`${DATE}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const nextDayKey = nextDay.toISOString().slice(0, 10);
    await upsertJournal("forex", { journalDate: nextDayKey });

    const adjacent = await daily.listAdjacentJournalDates("forex", DATE);
    expect(adjacent.next).toBe(nextDayKey);
  });
});
