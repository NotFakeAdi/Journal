/**
 * Backup → restore against a real PostgreSQL database. Runs in its own
 * throwaway database (created next to journal_test and dropped at the end),
 * because the test empties and replaces every journal table, which would
 * disturb other integration tests sharing journal_test. Image bytes use the
 * database storage driver, inside that throwaway database.
 *
 * seed → backup (format 4, media manifest) → empty the database (like a fresh
 * install, seeded EURUSD included) → preview → restore → identical counts and
 * figures, ids kept; then restore into a non-empty journal (duplicates
 * skipped, conflicts kept or taken, natural-key clash, replace), a forced
 * failure that rolls back, legacy formats 2 and 1, the media manifest and the
 * media archive round trip.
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
  let shotId: string;
  const SHOT_BYTES = Buffer.from("RIFF....WEBPVP8 fake"); // 20 bytes, the size on its image record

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
    process.env.STORAGE_DRIVER = "db";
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
    // Only the screenshot's file is stored; the logo has a record but no file ("metadata only").
    shotId = shot.id;
    await (await import("@/lib/storage")).storage().put(shot.storageKey, SHOT_BYTES, "image/webp");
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

  type Doc = { format: string; version: number; tables: Record<string, Record<string, unknown>[]>; mediaManifest?: Record<string, unknown>[] };
  const clone = () => JSON.parse(JSON.stringify(backupJson)) as Doc;
  const counts = async () => Object.fromEntries(Object.entries(await exportServer.exportFullBackup({ includeDeleted: true })).map(([k, rows]) => [k, rows.length]));
  const sum = (t: Partial<Record<string, number>>) => Object.values(t).reduce<number>((n, x) => n + (x ?? 0), 0);
  const sha = async (b: Uint8Array) => (await import("node:crypto")).createHash("sha256").update(b).digest("hex");

  it("seeded every table the backup is meant to carry, with a media manifest", async () => {
    for (const [table, n] of Object.entries(before)) {
      if (table === "tjSettings" || table === "tjImportBatches") expect(n, table).toBe(1);
      else expect(n, table).toBeGreaterThan(0);
    }
    expect(before.tjTrades).toBe(3);
    const doc = backupJson as Doc;
    expect(doc.format).toBe("journal-backup");
    expect(doc.version).toBe(4);
    const shot = doc.mediaManifest!.find((m) => m.id === shotId)!;
    expect(shot.sha256).toBe(await sha(SHOT_BYTES));
    expect(doc.mediaManifest!.filter((m) => m.sha256 === null)).toHaveLength(1); // the logo has no stored file
    // Nothing secret travels in a backup.
    expect(Object.keys(doc.tables)).not.toEqual(expect.arrayContaining(["ownerSessions"]));
    for (const secret of ["appSecrets", "ownerSessions", "trustedDevices", "shares", "shareSessions", "accessAttempts", "activityLog", "mediaObjects"]) expect(doc.tables[secret], secret).toBeUndefined();
  });

  it("previews the restore into an empty journal: everything new, and the media check", async () => {
    const parsed = restore.parseBackup(backupJson);
    const preview = await restore.previewRestore(parsed);
    expect(preview.canRestore).toBe(true);
    expect(preview.journalHasData).toBe(false);
    expect(preview.trades).toMatchObject({ forex: 2, crypto: 1 });
    const trades = preview.counts.find((c) => c.table === "tjTrades")!;
    expect(trades).toMatchObject({ rows: 3, new: 3, duplicate: 0, conflict: 0 });
    expect(preview.media.total).toBe(2);
    expect(preview.media.ok).toBe(1);
    expect(preview.media.metadataOnly).toHaveLength(1);
    expect(preview.notes.join(" ")).toMatch(/metadata only/);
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
    const net = (rows: { currency: unknown; netPnl: unknown }[]) =>
      rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [String(r.currency)]: (acc[String(r.currency)] ?? 0) + Number(r.netPnl ?? 0) }), {});
    expect(net(tradesAfter)).toEqual(net(tradesBefore as { currency: unknown; netPnl: unknown }[]));
  });

  it("restoring the same backup into the now non-empty journal finds only duplicates and changes nothing", async () => {
    const parsed = restore.parseBackup(backupJson);
    const preview = await restore.previewRestore(parsed);
    expect(preview.journalHasData).toBe(true);
    for (const c of preview.counts) expect(c.new, c.table).toBe(0);
    expect(preview.counts.find((c) => c.table === "tjTrades")).toMatchObject({ duplicate: 3, conflict: 0 });
    const beforeCounts = await counts();
    const result = await restore.restoreBackup(parsed);
    expect(sum(result.inserted)).toBe(0);
    expect(sum(result.updated)).toBe(0);
    expect(result.skippedDuplicates.tjTrades).toBe(3);
    expect(await counts()).toEqual(beforeCounts);
  });

  it("keeps my version of a conflicting trade by default, and takes the backup's when chosen", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    // Edit the trade here and drop one of its fills.
    await db.update(schema.tjTrades).set({ thesis: "Edited here" }).where(eq(schema.tjTrades.id, forexTradeId));
    const [fill] = await db.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, forexTradeId));
    await db.delete(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.id, fill.id));
    // The backup also carries a tag this journal doesn't have.
    const doc = clone();
    const newTagId = crypto.randomUUID();
    doc.tables.tjTags.push({ id: newTagId, kind: "mistake", name: "Chased entry", slug: "chased-entry", description: "", active: true });

    const parsed = restore.parseBackup(doc);
    const preview = await restore.previewRestore(parsed);
    const key = `tjTrades:${forexTradeId}`;
    expect(preview.conflicts.map((c) => c.key)).toContain(key);
    expect(preview.conflicts.find((c) => c.key === key)?.reason).toMatch(/same id, different content/);
    expect(preview.counts.find((c) => c.table === "tjTags")).toMatchObject({ new: 1 });

    // Default ("add"): new records added, my version kept.
    const kept = await restore.restoreBackup(parsed);
    expect(kept.inserted.tjTags).toBe(1);
    expect(kept.keptMine.tjTrades).toBe(1);
    const [mine] = await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, forexTradeId));
    expect(mine.thesis).toBe("Edited here");
    expect(await db.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, forexTradeId))).toHaveLength(1);

    // Resolve: the backup's version for this conflict (bulk stays "mine").
    const taken = await restore.restoreBackup(restore.parseBackup(doc), { mode: "resolve", bulk: "mine", resolutions: { [key]: "theirs" } });
    expect(taken.updated.tjTrades).toBe(1);
    expect(taken.inserted.tjTradeExecutions).toBe(2); // the trade's details and links are replaced by the backup's
    const [theirs] = await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, forexTradeId));
    expect(theirs.thesis).toBe(tradesBefore.find((t) => t.id === forexTradeId)!.thesis);
    expect(await db.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, forexTradeId))).toHaveLength(2);
    expect(await db.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, forexTradeId))).toHaveLength(1);
    expect(theirs.netPnl).toBe(tradesBefore.find((t) => t.id === forexTradeId)!.netPnl);
  });

  it("reports a natural-key clash (same account and external id, different id) and resolves it in bulk", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    await db.update(schema.tjTrades).set({ thesis: "Edited again" }).where(eq(schema.tjTrades.id, forexTradeId));
    const doc = clone();
    const otherId = crypto.randomUUID();
    const trade = doc.tables.tjTrades.find((t) => t.id === forexTradeId)!;
    trade.id = otherId;
    for (const child of ["tjForexDetails", "tjTradeExecutions", "tjTradeMedia", "tjTradeStrategies", "tjTradeTags"]) {
      for (const r of doc.tables[child]) if (r.tradeId === forexTradeId) r.tradeId = otherId;
    }
    const preview = await restore.previewRestore(restore.parseBackup(doc));
    const conflict = preview.conflicts.find((c) => c.key === `tjTrades:${otherId}`);
    expect(conflict?.reason).toMatch(/account and external id/);

    const before = await counts();
    const result = await restore.restoreBackup(restore.parseBackup(doc), { mode: "resolve", bulk: "theirs" });
    expect(result.updated.tjTrades).toBe(1);
    // The existing trade took the backup's content and kept its id; no second copy appeared.
    expect((await counts()).tjTrades).toBe(before.tjTrades);
    const [row] = await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, forexTradeId));
    expect(row.thesis).toBe(trade.thesis);
    expect(await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, otherId))).toHaveLength(0);
  });

  it("a failure mid-restore rolls everything back and names the table, row and reason", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    const doc = clone();
    // A new account and a new trade on it (inserted first), then a tag link to a tag that exists nowhere.
    const accountId = crypto.randomUUID();
    const tradeId = crypto.randomUUID();
    doc.tables.tjAccounts.push({ ...doc.tables.tjAccounts[0], id: accountId, slug: "rollback-account", nickname: "Rollback" });
    const src = doc.tables.tjTrades.find((t) => t.id === cryptoTradeId)!;
    doc.tables.tjTrades.push({ ...src, id: tradeId, slug: "rollback-trade", accountId, externalId: null, importBatchId: null, phaseId: null });
    doc.tables.tjTradeTags.push({ tradeId, tagId: crypto.randomUUID() });
    const linkRow = doc.tables.tjTradeTags.length;

    const before = await counts();
    const err = await restore.restoreBackup(restore.parseBackup(doc)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(restore.RestoreFailure);
    expect((err as Error).message).toMatch(new RegExp(`Nothing was restored\\. Trade tag links row ${linkRow} `));
    expect((err as Error).message).toMatch(/refers to a record/);
    expect(await counts()).toEqual(before);
    expect(await db.select().from(schema.tjAccounts).where(eq(schema.tjAccounts.id, accountId))).toHaveLength(0);
    expect(await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, tradeId))).toHaveLength(0);
  });

  it("replace everything needs REPLACE, then wipes the journal tables and restores the backup", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    await expect(restore.restoreBackup(restore.parseBackup(backupJson), { mode: "replace" })).rejects.toThrow(/REPLACE/);
    const [extra] = await db.insert(schema.tjAccounts).values({ slug: "not-in-backup", nickname: "Extra", assetClass: "forex", currency: "USD", startingBalance: 1000 }).returning();
    await db.update(schema.tjTrades).set({ thesis: "Changed before replace" }).where(eq(schema.tjTrades.id, cryptoTradeId));

    const result = await restore.restoreBackup(restore.parseBackup(backupJson), { mode: "replace", confirm: "REPLACE" });
    expect(result.wiped.tjAccounts).toBeGreaterThanOrEqual(3);
    expect(result.inserted.tjTrades).toBe(3);
    expect(await db.select().from(schema.tjAccounts).where(eq(schema.tjAccounts.id, extra.id))).toHaveLength(0);
    const after = await counts();
    for (const [table, n] of Object.entries(before)) if (table !== "tjInstruments" && table !== "media") expect(after[table], table).toBe(n);
    const [cr] = await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, cryptoTradeId));
    expect(cr.thesis).toBe(tradesBefore.find((t) => t.id === cryptoTradeId)!.thesis);
    // Image records are never wiped, so no stored file loses its record.
    expect((await db.select().from(schema.media)).length).toBe(before.media);
  });

  it("restores an older backup (format 2) that has no entry-model lists, confluences, typed size or manifest", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const old = clone();
    old.version = 2;
    delete old.mediaManifest;
    for (const t of old.tables.tjTrades) {
      delete t.entryModels;
      delete t.analysisTimeframes;
      delete t.confluences;
      delete t.sizeInput;
      delete t.deletedAt;
    }
    // Empty again (fresh install, seeded EURUSD), then restore the old file.
    for (const table of Object.values(exportServer.BACKUP_TABLES).reverse()) await db.delete(table as never);
    await db
      .insert(schema.tjInstruments)
      .values({ assetClass: "forex", symbol: "EURUSD", displayName: "Euro / US Dollar", baseAsset: "EUR", quoteCurrency: "USD", marketType: "forex", settlementCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 });
    const parsed = restore.parseBackup(old);
    expect(parsed.version).toBe(2);
    expect(parsed.mediaManifest).toBeNull();
    expect(parsed.migrations.join(" ")).toMatch(/Format 2/);
    const result = await restore.restoreBackup(parsed);
    expect(result.inserted.tjTrades).toBe(3);
    expect(result.media.unverified).toBe(1); // file present, no hash to check against
    const rows = await db.select().from(schema.tjTrades);
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      // The single saved entry model becomes a one-item list; the other new columns start empty.
      expect(r.entryModels).toEqual(r.entryModel ? [r.entryModel] : []);
      expect(r.analysisTimeframes).toEqual([]);
      expect(r.confluences).toEqual([]);
      expect(r.sizeInput).toBeNull();
    }
    for (const t of tradesBefore) {
      const a = rows.find((x) => x.id === t.id)!;
      expect(a.netPnl).toEqual(t.netPnl);
      expect(a.quantity).toEqual(t.quantity);
    }

    // Format 1 (no format or version field) is read too; into this journal it is all duplicates.
    const v1 = { tables: JSON.parse(JSON.stringify(old.tables)) as Doc["tables"] };
    const p1 = restore.parseBackup(v1);
    expect(p1.version).toBe(1);
    const preview = await restore.previewRestore(p1);
    expect(preview.counts.find((c) => c.table === "tjTrades")).toMatchObject({ new: 0, duplicate: 3, conflict: 0 });
  });

  it("validates the media manifest: a changed file is reported as a hash mismatch, a missing one as metadata only", async () => {
    const { storage } = await import("@/lib/storage");
    const { schema } = dbmod;
    const { eq } = await import("drizzle-orm");
    const [shot] = await dbmod.db().select().from(schema.media).where(eq(schema.media.id, shotId));
    await storage().put(shot.storageKey, Buffer.from("different bytes"), "image/webp");
    const preview = await restore.previewRestore(restore.parseBackup(backupJson));
    expect(preview.media.mismatched.map((m) => m.id)).toEqual([shotId]);
    expect(preview.media.metadataOnly).toHaveLength(1);
    expect(preview.notes.join(" ")).toMatch(/differ from the backup's hash/);

    const bad = clone();
    bad.mediaManifest![0].sha256 = "not-a-hash";
    expect(() => restore.parseBackup(bad)).toThrow(/media manifest is malformed/);
    const stray = clone();
    stray.mediaManifest!.push({ id: crypto.randomUUID(), storageKey: "media/x.webp", mimeType: "image/webp", sizeBytes: 1, sha256: null });
    expect(() => restore.parseBackup(stray)).toThrow(/no image record/);
  });

  it("media archive round trip: streamed out, hash-checked back in through storage, never overwriting", async () => {
    const { storage } = await import("@/lib/storage");
    const { schema } = dbmod;
    const { eq } = await import("drizzle-orm");
    const [shot] = await dbmod.db().select().from(schema.media).where(eq(schema.media.id, shotId));
    await storage().put(shot.storageKey, SHOT_BYTES, "image/webp");

    const text = await new Response(exportServer.buildMediaArchiveStream()).text();
    const archive = JSON.parse(text) as { format: string; items: { id: string; sha256: string; base64: string }[]; missing: string[] };
    expect(archive.format).toBe("journal-media-archive");
    expect(archive.items.map((i) => i.id)).toEqual([shotId]);
    expect(archive.missing).toHaveLength(1); // the logo's file was never stored
    expect(Buffer.from(archive.items[0].base64, "base64").equals(SHOT_BYTES)).toBe(true);

    // Lose the file, then restore it from the archive (read as a stream, line by line).
    await storage().delete(shot.storageKey);
    const stream = new Response(text).body!;
    const result = await restore.restoreMediaArchive(restore.streamLines(stream));
    expect(result.written).toBe(1);
    expect(result.missingInArchive).toHaveLength(1);
    expect((await storage().get(shot.storageKey))?.equals(SHOT_BYTES)).toBe(true);

    // Again: already present. A different file at the same place is kept, not overwritten.
    const again = await restore.restoreMediaArchive(restore.streamLines(new Response(text).body!));
    expect(again).toMatchObject({ written: 0, alreadyPresent: 1 });
    await storage().put(shot.storageKey, Buffer.from("newer"), "image/webp");
    const kept = await restore.restoreMediaArchive(restore.streamLines(new Response(text).body!));
    expect(kept.keptExisting).toEqual([shotId]);
    expect((await storage().get(shot.storageKey))?.toString()).toBe("newer");

    // Tampered bytes fail the hash check and are not written.
    await storage().delete(shot.storageKey);
    const tampered = text.replace(archive.items[0].base64, Buffer.from("tampered").toString("base64"));
    const bad = await restore.restoreMediaArchive(restore.streamLines(new Response(tampered).body!));
    expect(bad.hashMismatch).toEqual([shotId]);
    expect(await storage().get(shot.storageKey)).toBeNull();

    // An item with no image record here is reported, not written.
    const orphan = text.replace(new RegExp(shotId, "g"), crypto.randomUUID());
    expect((await restore.restoreMediaArchive(restore.streamLines(new Response(orphan).body!))).noRecord).toHaveLength(1);
    await expect(restore.restoreMediaArchive(restore.streamLines(new Response('{"hello":1}').body!))).rejects.toThrow(/isn't a Journal media archive/);
  });

  it("rejects a backup whose trade context lists are malformed", () => {
    const broken = clone();
    broken.tables.tjTrades[0].confluences = "FVG";
    broken.tables.tjTrades[1].sizeInput = { unit: "lots", amount: 1 };
    expect(() => restore.parseBackup(broken)).toThrow(/confluences: must be a list of text/);
    expect(() => restore.parseBackup(broken)).toThrow(/sizeInput: must be empty/);
  });

  it("rejects files that aren't a valid backup, with the reason", () => {
    expect(() => restore.parseBackup({ hello: "world" })).toThrow(/isn't a Journal backup/);
    expect(() => restore.parseBackup({ format: "journal-backup", version: 99, tables: { tjTrades: [] } })).toThrow(/newer version/);
    const broken = clone();
    broken.tables.tjTrades[0].netPnl = "lots";
    broken.tables.tjTrades[1].openedAt = "yesterday";
    expect(() => restore.parseBackup(broken)).toThrow(/Trades row 1, netPnl: not a valid number/);
  });
});
