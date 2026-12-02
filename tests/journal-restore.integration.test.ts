/**
 * Backup → restore round trip against a real PostgreSQL database. Runs in its
 * own throwaway database (created next to journal_test and dropped at the
 * end), because the test has to empty every journal table, which would
 * disturb other integration tests sharing journal_test.
 *
 * seed → backup → empty the database (like a fresh install, seeded EURUSD
 * included) → preview → restore → identical counts and figures, ids kept.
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

const DB_NAME = `journal_restore_${Math.random().toString(36).slice(2, 10)}`;
const RESTORE_URL = TEST_URL ? TEST_URL.replace(/\/[^/]+$/, `/${DB_NAME}`) : "";

describe.skipIf(!TEST_URL)("backup and restore round trip (Postgres)", () => {
  let created = false;
  let dbmod: typeof import("@/db");
  let exportServer: typeof import("@/lib/journal/server/export");
  let restore: typeof import("@/lib/journal/server/restore");
  let backupJson: unknown;
  let before: Record<string, number>;
  let tradesBefore: Record<string, unknown>[];
  let forexTradeId: string;
  let cryptoTradeId: string;
  let freshEurUsdId: string;

  beforeAll(async () => {
    const { Pool } = await import("pg");
    const admin = new Pool({ connectionString: TEST_URL, max: 1 });
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    await admin.end();
    created = true;

    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({ connectionString: RESTORE_URL, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();

    process.env.DATABASE_URL = RESTORE_URL;
    process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    dbmod = await import("@/db");
    exportServer = await import("@/lib/journal/server/export");
    restore = await import("@/lib/journal/server/restore");
    const trades = await import("@/lib/journal/server/trades");
    const instruments = await import("@/lib/journal/server/instruments");
    const strategies = await import("@/lib/journal/server/strategies");
    const tags = await import("@/lib/journal/server/tags");
    const { schema } = dbmod;
    const db = dbmod.db();

    /* ------------------------------- Seed ------------------------------- */
    const eurusd = await instruments.ensureEurUsdInstrument();
    const usdjpy = await instruments.createForexInstrument({
      symbol: "USDJPY",
      displayName: "",
      baseAsset: "USD",
      quoteCurrency: "JPY",
      contractSize: 100_000,
      pipSize: 0.01,
      pricePrecision: 3,
      quantityPrecision: 2,
      notes: "",
      active: true,
    });
    const btc = await instruments.createCryptoInstrument({
      symbol: "BTCUSDT",
      displayName: "BTC perp",
      baseAsset: "BTC",
      quoteCurrency: "USDT",
      marketType: "perpetual",
      contractType: "linear",
      settlementCurrency: "USDT",
      contractSize: 1,
      pricePrecision: 1,
      quantityPrecision: 3,
      quantityUnit: "coins",
      makerFeeRate: 0.0002,
      takerFeeRate: 0.0005,
      notes: "",
      active: true,
    });
    const [logo] = await db
      .insert(schema.media)
      .values({ storageKey: `media/${DB_NAME}/logo.webp`, filename: "logo.webp", mimeType: "image/webp", sizeBytes: 10, status: "ready" })
      .returning();
    const [shot] = await db
      .insert(schema.media)
      .values({ storageKey: `media/${DB_NAME}/shot.webp`, filename: "shot.webp", mimeType: "image/webp", sizeBytes: 20, width: 1600, height: 900, status: "ready" })
      .returning();
    const [firm] = await db.insert(schema.tjPropFirms).values({ name: "Test Firm", slug: "test-firm", logoId: logo.id }).returning();
    await db.insert(schema.tjRuleTemplates).values({ firmId: firm.id, name: "Two-step 100k", assetClass: "forex", rules: { dailyLossPct: 5, maxLossPct: 10 } });
    const [fxAccount] = await db
      .insert(schema.tjAccounts)
      .values({ slug: "fx-eval", nickname: "FX eval", assetClass: "forex", firmId: firm.id, currency: "USD", startingBalance: 100_000, accountSize: 100_000 })
      .returning();
    const [phase] = await db.insert(schema.tjAccountPhases).values({ accountId: fxAccount.id, position: 1, name: "Phase 1", status: "active", startingBalance: 100_000, rules: { profitTargetPct: 8 } }).returning();
    await db.insert(schema.tjAccountSnapshots).values({ accountId: fxAccount.id, phaseId: phase.id, takenAt: new Date("2026-01-05T20:00:00Z"), balance: 100_241.5, equity: 100_241.5 });
    await db.insert(schema.tjTransactions).values({ firmId: firm.id, accountId: fxAccount.id, kind: "purchase", amount: 549, currency: "USD", occurredOn: "2026-01-02", receiptId: logo.id });
    const [cryptoAccount] = await db.insert(schema.tjAccounts).values({ slug: "crypto-personal", nickname: "Crypto", assetClass: "crypto", accountKind: "personal", currency: "USDT", startingBalance: 10_000 }).returning();
    const strategy = await strategies.createStrategy({
      kind: "setup",
      name: "London sweep",
      description: "",
      assetClasses: ["forex", "crypto"],
      entryRules: "",
      checklist: ["HTF bias", "Sweep"],
      timeframe: "15m",
      session: "london",
      referenceMedia: [shot.id],
      notes: "",
      active: true,
    });
    const tag = await tags.createMistakeTag({ name: "Moved stop", description: "", active: true });
    const [batch] = await db.insert(schema.tjImportBatches).values({ assetClass: "forex", accountId: fxAccount.id, format: "mt4_forex", filename: "history.csv", rowCount: 0 }).returning();

    const common = {
      phaseId: null,
      status: "closed" as const,
      tradeDate: null,
      riskBasis: "stop_loss" as const,
      manualRisk: null,
      otherCosts: 0,
      pnlSource: "calculated" as const,
      manualGross: null,
      timeframe: "15m" as const,
      marketBias: "Bullish",
      entryModel: "Liquidity sweep",
      planFollowed: "yes" as const,
      followedRules: true,
      emotionBefore: "Calm",
      emotionDuring: "Focused",
      emotionAfter: "Satisfied",
      executionRating: 4,
      disciplineRating: 5,
      thesis: "Asia low swept into London open",
      entryReason: "MSS on 5m",
      exitReason: "Target",
      notes: "",
      lesson: "Patience",
      privateNotes: "private",
      mae: 40,
      mfe: 300,
    };
    const fx = await trades.createForexTrade({
      ...common,
      accountId: fxAccount.id,
      phaseId: phase.id,
      instrumentId: eurusd.id,
      direction: "long",
      openedAt: "2026-01-05T09:00:00.000Z",
      closedAt: "2026-01-05T10:00:00.000Z",
      entryPrice: 1.085,
      exitPrice: 1.0875,
      stopLoss: 1.083,
      takeProfit: 1.09,
      quantity: 1,
      balanceAtEntry: 100_000,
      commission: 7,
      strategyIds: [strategy.id],
      mistakeTagIds: [tag.id],
      media: [{ mediaId: shot.id, kind: "entry", caption: "Entry on the 5m", position: 0 }],
      fills: [
        { side: "entry", executedAt: "2026-01-05T09:00:00.000Z", price: 1.085, quantity: 1, fee: 0, note: "" },
        { side: "exit", executedAt: "2026-01-05T10:00:00.000Z", price: 1.0875, quantity: 1, fee: 0, note: "" },
      ],
      session: "auto",
      swap: -1.5,
      quoteToAccountRate: null,
    });
    forexTradeId = fx.id;
    await db.update(schema.tjTrades).set({ importBatchId: batch.id, externalId: "T1" }).where((await import("drizzle-orm")).eq(schema.tjTrades.id, fx.id));
    const jpy = await trades.createForexTrade({
      ...common,
      accountId: fxAccount.id,
      instrumentId: usdjpy.id,
      direction: "short",
      openedAt: "2026-01-06T13:30:00.000Z",
      closedAt: "2026-01-06T15:00:00.000Z",
      entryPrice: 155,
      exitPrice: 154.5,
      stopLoss: 155.4,
      takeProfit: 154,
      quantity: 1,
      balanceAtEntry: 100_241.5,
      commission: 0,
      strategyIds: [],
      mistakeTagIds: [],
      media: [],
      fills: [],
      session: "auto",
      swap: 0,
      quoteToAccountRate: null,
    });
    void jpy;
    const cr = await trades.createCryptoTrade({
      ...common,
      accountId: cryptoAccount.id,
      instrumentId: btc.id,
      direction: "long",
      openedAt: "2026-01-07T09:00:00.000Z",
      closedAt: "2026-01-07T12:00:00.000Z",
      entryPrice: 60_000,
      exitPrice: 61_000,
      stopLoss: 59_500,
      takeProfit: 62_000,
      quantity: 0.1,
      balanceAtEntry: 10_000,
      commission: 0,
      strategyIds: [strategy.id],
      mistakeTagIds: [],
      media: [],
      fills: [],
      contractSize: null,
      leverage: 10,
      liquidationPrice: 54_500,
      fees: null,
      makerFees: null,
      takerFees: null,
      entryLiquidity: "taker",
      exitLiquidity: "maker",
      funding: -1.2,
      settlementToAccountRate: null,
      entryModels: ["OTE", "Liquidity sweep"],
      analysisTimeframes: ["4h", "1D"],
      confluences: ["FVG", "SMT"],
      sizeInput: { unit: "quote", amount: 6000, currency: "USDT", price: 60_000 },
    });
    cryptoTradeId = cr.id;
    await db.insert(schema.tjDailyJournals).values({ assetClass: "forex", journalDate: "2026-01-05", htfBias: "Bullish", reflection: "Good day", media: [shot.id] });
    await db.insert(schema.tjReviews).values({ kind: "weekly", scope: "combined", periodStart: "2026-01-05", periodEnd: "2026-01-11", slug: "week-2026-01-05", reflection: { wentWell: "Patience" } });
    await db.insert(schema.tjFxRates).values({ fromCurrency: "USDT", toCurrency: "USD", rate: 1, asOf: "2026-01-01" });
    await db.insert(schema.tjSettings).values({ key: "journal", value: { timeZone: "Europe/London", reportingCurrency: "USD" } });

    /* ------------------------------ Backup ------------------------------ */
    const doc = await exportServer.buildBackup();
    backupJson = JSON.parse(JSON.stringify(doc)); // exactly what the download carries
    before = Object.fromEntries(Object.entries(doc.tables).map(([k, rows]) => [k, rows.length]));
    tradesBefore = (await db.select().from(schema.tjTrades)).map((t) => ({ ...t }));

    /* --------------- Empty the database, like a fresh install --------------- */
    const order = Object.values(exportServer.BACKUP_TABLES).reverse();
    for (const table of order) await db.delete(table as never);
    const [fresh] = await db
      .insert(schema.tjInstruments)
      .values({ assetClass: "forex", symbol: "EURUSD", displayName: "Euro / US Dollar", baseAsset: "EUR", quoteCurrency: "USD", marketType: "forex", settlementCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 })
      .returning();
    freshEurUsdId = fresh.id;
  });

  afterAll(async () => {
    await globalThis.__journalPool?.end();
    globalThis.__journalPool = undefined;
    if (!created) return;
    const { Pool } = await import("pg");
    const admin = new Pool({ connectionString: TEST_URL, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await admin.end();
  });

  it("seeded every table the backup is meant to carry", () => {
    for (const [table, n] of Object.entries(before)) {
      if (table === "tjSettings" || table === "tjImportBatches") expect(n, table).toBe(1);
      else expect(n, table).toBeGreaterThan(0);
    }
    expect(before.tjTrades).toBe(3);
    expect((backupJson as { format: string; version: number }).format).toBe("journal-backup");
    expect((backupJson as { version: number }).version).toBe(3);
  });

  it("previews the restore: counts, an empty journal, and the reused EURUSD row", async () => {
    const parsed = restore.parseBackup(backupJson);
    const preview = await restore.previewRestore(parsed);
    expect(preview.canRestore).toBe(true);
    expect(preview.blockers).toEqual([]);
    expect(preview.trades).toMatchObject({ forex: 2, crypto: 1 });
    expect(preview.counts.find((c) => c.table === "tjTrades")?.rows).toBe(3);
    expect(preview.notes.join(" ")).toMatch(/EURUSD/);
  });

  it("restores everything in one go with identical counts, ids and figures", async () => {
    const parsed = restore.parseBackup(backupJson);
    const result = await restore.restoreBackup(parsed);
    expect(result.inserted.tjTrades).toBe(3);

    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    const after = await exportServer.exportFullBackup();
    for (const [table, n] of Object.entries(before)) expect(after[table].length, table).toBe(n);

    const tradesAfter = await db.select().from(schema.tjTrades);
    for (const t of tradesBefore) {
      const a = tradesAfter.find((x) => x.id === t.id);
      expect(a, `trade ${t.id}`).toBeTruthy();
      for (const k of ["slug", "accountId", "phaseId", "netPnl", "grossPnl", "realizedR", "initialRisk", "riskPct", "plannedRr", "commission", "financing", "session", "thesis", "privateNotes", "externalId", "importBatchId", "entryModel", "entryModels", "analysisTimeframes", "confluences", "sizeInput"] as const) {
        expect(a![k], `${k} of ${t.slug}`).toEqual(t[k]);
      }
      expect(a!.openedAt.toISOString()).toBe((t.openedAt as Date).toISOString());
      expect(a!.conversion).toEqual(t.conversion);
    }
    // The EURUSD trade now points at this journal's own EURUSD row; the others keep theirs.
    expect(tradesAfter.find((x) => x.id === forexTradeId)?.instrumentId).toBe(freshEurUsdId);
    expect(tradesAfter.find((x) => x.id === cryptoTradeId)?.instrumentId).toBe(tradesBefore.find((x) => x.id === cryptoTradeId)?.instrumentId);

    const [fxDetail] = await db.select().from(schema.tjForexDetails).where(eq(schema.tjForexDetails.tradeId, forexTradeId));
    expect(fxDetail.pips).toBe(25);
    const [crDetail] = await db.select().from(schema.tjCryptoDetails).where(eq(schema.tjCryptoDetails.tradeId, cryptoTradeId));
    expect(crDetail.leverage).toBe(10);
    expect(crDetail.liquidationPrice).toBe(54_500);
    expect(await db.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, forexTradeId))).toMatchObject([{ kind: "entry", caption: "Entry on the 5m" }]);
    expect(await db.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, forexTradeId))).toHaveLength(2);
    expect(await db.select().from(schema.tjTradeStrategies)).toHaveLength(2);
    expect(await db.select().from(schema.tjTradeTags)).toHaveLength(1);
    const [settings] = await db.select().from(schema.tjSettings);
    expect(settings.value).toMatchObject({ timeZone: "Europe/London" });

    // Net P&L per currency matches the original exactly.
    const sum = (rows: { currency: unknown; netPnl: unknown }[]) =>
      rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [String(r.currency)]: (acc[String(r.currency)] ?? 0) + Number(r.netPnl ?? 0) }), {});
    expect(sum(tradesAfter)).toEqual(sum(tradesBefore as { currency: unknown; netPnl: unknown }[]));
  });

  it("refuses to restore into a journal that is no longer empty, changing nothing", async () => {
    const parsed = restore.parseBackup(backupJson);
    const preview = await restore.previewRestore(parsed);
    expect(preview.canRestore).toBe(false);
    expect(preview.blockers[0]).toMatch(/already holds/);
    await expect(restore.restoreBackup(parsed)).rejects.toThrow(/Nothing was restored/);
    const after = await exportServer.exportFullBackup();
    expect(after.tjTrades.length).toBe(3);
  });

  it("restores an older backup (format 2) that has no entry-model lists, confluences or typed size", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const old = JSON.parse(JSON.stringify(backupJson)) as { version: number; tables: Record<string, Record<string, unknown>[]> };
    old.version = 2;
    for (const t of old.tables.tjTrades) {
      delete t.entryModels;
      delete t.analysisTimeframes;
      delete t.confluences;
      delete t.sizeInput;
    }
    // Empty again (fresh install, seeded EURUSD), then restore the old file.
    for (const table of Object.values(exportServer.BACKUP_TABLES).reverse()) await db.delete(table as never);
    await db
      .insert(schema.tjInstruments)
      .values({ assetClass: "forex", symbol: "EURUSD", displayName: "Euro / US Dollar", baseAsset: "EUR", quoteCurrency: "USD", marketType: "forex", settlementCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 });
    const parsed = restore.parseBackup(old);
    expect(parsed.version).toBe(2);
    const result = await restore.restoreBackup(parsed);
    expect(result.inserted.tjTrades).toBe(3);
    const rows = await db.select().from(schema.tjTrades);
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      // The single saved entry model becomes a one-item list; the other new columns start empty.
      expect(r.entryModels).toEqual(r.entryModel ? [r.entryModel] : []);
      expect(r.analysisTimeframes).toEqual([]);
      expect(r.confluences).toEqual([]);
      expect(r.sizeInput).toBeNull();
    }
    // Figures are restored exactly as saved.
    for (const t of tradesBefore) {
      const a = rows.find((x) => x.id === t.id)!;
      expect(a.netPnl).toEqual(t.netPnl);
      expect(a.quantity).toEqual(t.quantity);
    }
  });

  it("rejects a backup whose trade context lists are malformed", () => {
    const broken = JSON.parse(JSON.stringify(backupJson)) as { tables: { tjTrades: Record<string, unknown>[] } };
    broken.tables.tjTrades[0].confluences = "FVG";
    broken.tables.tjTrades[1].sizeInput = { unit: "lots", amount: 1 };
    expect(() => restore.parseBackup(broken)).toThrow(/confluences: must be a list of text/);
    expect(() => restore.parseBackup(broken)).toThrow(/sizeInput: must be empty/);
  });

  it("rejects files that aren't a valid backup, with the reason", () => {
    expect(() => restore.parseBackup({ hello: "world" })).toThrow(/isn't a Journal backup/);
    expect(() => restore.parseBackup({ format: "journal-backup", version: 99, tables: { tjTrades: [] } })).toThrow(/newer version/);
    const broken = JSON.parse(JSON.stringify(backupJson)) as { tables: { tjTrades: Record<string, unknown>[] } };
    broken.tables.tjTrades[0].netPnl = "lots";
    broken.tables.tjTrades[1].openedAt = "yesterday";
    expect(() => restore.parseBackup(broken)).toThrow(/Trades row 1, netPnl: not a valid number/);
  });
});
