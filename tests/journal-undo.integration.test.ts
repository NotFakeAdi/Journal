/**
 * Trade soft delete, undo and permanent delete against a real PostgreSQL
 * database, in its own throwaway database (created next to journal_test and
 * dropped at the end) so analytics, calendar and review totals see only this
 * test's trades. Image bytes use the database storage driver.
 *
 *  - a deleted trade disappears from facts, analytics, the calendar, review
 *    reports, lists, detail, search, mistake stats, CSV export and the backup;
 *  - undo (restoreTrade) brings back the trade with its fills, details and
 *    screenshot/strategy/tag links, and every figure;
 *  - permanent delete only from Recently deleted: links go, an image goes only
 *    when nothing else uses it (bytes too);
 *  - an import row matching a soft-deleted trade is reported, never re-created.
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

const DB_NAME = `journal_undo_${Math.random().toString(36).slice(2, 10)}`;
const UNDO_URL = TEST_URL ? TEST_URL.replace(/\/[^/]+$/, `/${DB_NAME}`) : "";

describe.skipIf(!TEST_URL)("trade soft delete, undo and permanent delete (Postgres)", () => {
  let created = false;
  let dbmod: typeof import("@/db");
  let trades: typeof import("@/lib/journal/server/trades");
  let facts: typeof import("@/lib/journal/server/facts");
  let analytics: typeof import("@/lib/journal/server/analytics");
  let calendar: typeof import("@/lib/journal/server/calendar");
  let reviews: typeof import("@/lib/journal/server/reviews");
  let exportServer: typeof import("@/lib/journal/server/export");
  let search: typeof import("@/lib/journal/server/search");
  let tagsServer: typeof import("@/lib/journal/server/tags");
  let importServer: typeof import("@/lib/journal/server/import");
  let storageMod: typeof import("@/lib/storage");

  let accountId: string;
  let tagId: string;
  let keepId: string;
  let goneId: string;
  let soloMedia: { id: string; storageKey: string };
  let sharedMedia: { id: string; storageKey: string };
  let goneNet: number;

  const NOW = new Date("2026-03-20T12:00:00Z");

  beforeAll(async () => {
    const { Pool } = await import("pg");
    const admin = new Pool({ connectionString: TEST_URL, max: 1 });
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    await admin.end();
    created = true;
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({ connectionString: UNDO_URL, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();

    process.env.DATABASE_URL = UNDO_URL;
    process.env.STORAGE_DRIVER = "db";
    process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    dbmod = await import("@/db");
    trades = await import("@/lib/journal/server/trades");
    facts = await import("@/lib/journal/server/facts");
    analytics = await import("@/lib/journal/server/analytics");
    calendar = await import("@/lib/journal/server/calendar");
    reviews = await import("@/lib/journal/server/reviews");
    exportServer = await import("@/lib/journal/server/export");
    search = await import("@/lib/journal/server/search");
    tagsServer = await import("@/lib/journal/server/tags");
    importServer = await import("@/lib/journal/server/import");
    storageMod = await import("@/lib/storage");
    const instruments = await import("@/lib/journal/server/instruments");
    const { schema } = dbmod;
    const db = dbmod.db();

    const eurusd = await instruments.ensureEurUsdInstrument();
    const [account] = await db.insert(schema.tjAccounts).values({ slug: "undo-fx", nickname: "Undo FX", assetClass: "forex", currency: "USD", startingBalance: 100_000 }).returning();
    accountId = account.id;
    const tag = await tagsServer.createMistakeTag({ name: "Moved stop", description: "", active: true });
    tagId = tag.id;

    const bytes = (s: string) => Buffer.from(s);
    const [solo] = await db.insert(schema.media).values({ storageKey: `media/${DB_NAME}/solo.webp`, filename: "solo.webp", mimeType: "image/webp", sizeBytes: 4, status: "ready" }).returning();
    const [shared] = await db.insert(schema.media).values({ storageKey: `media/${DB_NAME}/shared.webp`, filename: "shared.webp", mimeType: "image/webp", sizeBytes: 6, status: "ready" }).returning();
    await storageMod.storage().put(solo.storageKey, bytes("solo"), "image/webp");
    await storageMod.storage().put(shared.storageKey, bytes("shared"), "image/webp");
    soloMedia = solo;
    sharedMedia = shared;
    // The shared image is also used by a daily journal, so a permanent delete must keep it.
    await db.insert(schema.tjDailyJournals).values({ assetClass: "forex", journalDate: "2026-03-02", reflection: "Chart", media: [shared.id] });

    const base = {
      accountId,
      phaseId: null,
      instrumentId: eurusd.id,
      status: "closed" as const,
      tradeDate: null,
      riskBasis: "stop_loss" as const,
      manualRisk: null,
      otherCosts: 0,
      pnlSource: "calculated" as const,
      manualGross: null,
      timeframe: "15m" as const,
      marketBias: "",
      entryModel: "",
      planFollowed: "yes" as const,
      followedRules: true,
      emotionBefore: "",
      emotionDuring: "",
      emotionAfter: "",
      executionRating: 4,
      disciplineRating: 4,
      entryReason: "",
      exitReason: "",
      notes: "",
      lesson: "",
      privateNotes: "",
      mae: null,
      mfe: null,
      balanceAtEntry: 100_000,
      commission: 0,
      strategyIds: [],
      session: "auto" as const,
      swap: 0,
      quoteToAccountRate: null,
      quantity: 1,
      stopLoss: 1.083,
      takeProfit: 1.09,
    };
    const keep = await trades.createForexTrade({
      ...base,
      direction: "long",
      thesis: "Kept trade",
      openedAt: "2026-03-02T09:00:00.000Z",
      closedAt: "2026-03-02T10:00:00.000Z",
      entryPrice: 1.085,
      exitPrice: 1.087,
      mistakeTagIds: [],
      media: [],
      fills: [],
    });
    keepId = keep.id;
    const gone = await trades.createForexTrade({
      ...base,
      direction: "long",
      thesis: "Zebra setup to delete",
      openedAt: "2026-03-03T09:00:00.000Z",
      closedAt: "2026-03-03T10:00:00.000Z",
      entryPrice: 1.085,
      exitPrice: 1.0875,
      mistakeTagIds: [tagId],
      media: [
        { mediaId: solo.id, kind: "entry", caption: "solo", position: 0 },
        { mediaId: shared.id, kind: "exit", caption: "shared", position: 1 },
      ],
      fills: [
        { side: "entry", executedAt: "2026-03-03T09:00:00.000Z", price: 1.085, quantity: 1, fee: 0, note: "" },
        { side: "exit", executedAt: "2026-03-03T10:00:00.000Z", price: 1.0875, quantity: 1, fee: 0, note: "" },
      ],
    });
    goneId = gone.id;
    await db.update(schema.tjTrades).set({ externalId: "TICKET-9" }).where((await import("drizzle-orm")).eq(schema.tjTrades.id, goneId));
    goneNet = (await trades.getTradeDetail(goneId))!.trade.netPnl!;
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

  /** Everything the journal reports about March 2026, read fresh. */
  async function visible() {
    const fact = await facts.loadTradeFacts({ includeAll: true });
    const report = await analytics.loadAnalytics("forex", { from: "2026-03-01", to: "2026-03-31" });
    const month = await calendar.loadCalendarMonth("forex", 2026, 3);
    const review = await reviews.getReviewReport("monthly", "forex", "2026-03-01", NOW);
    const list = await trades.listTrades({});
    const found = await search.searchJournal("Zebra");
    const csv = await exportServer.exportTrades();
    const backup = await exportServer.exportFullBackup();
    const mistakes = await tagsServer.mistakeTagStats(tagId);
    return {
      facts: fact.map((f) => f.id).sort(),
      analyticsTrades: report.tradesConsidered,
      calendarTrades: month.monthTotal.trades,
      calendarNet: month.monthTotal.net,
      reviewTrades: review.report.overall.trades,
      list: list.items.map((t) => t.id).sort(),
      search: found.filter((r) => r.type === "trade").map((r) => r.id),
      csv: csv.map((r) => r.id).sort(),
      backupTrades: (backup.tjTrades as { id: string }[]).map((r) => r.id).sort(),
      backupFills: backup.tjTradeExecutions.length,
      backupLinks: backup.tjTradeMedia.length,
      mistakeTrades: mistakes.trades,
      detail: !!(await trades.getTradeDetail(goneId)),
    };
  }

  it("soft delete hides the trade from facts, analytics, calendar, review reports, lists, search and export", async () => {
    const before = await visible();
    expect(before.facts).toEqual([keepId, goneId].sort());
    expect(before.analyticsTrades).toBe(2);
    expect(before.reviewTrades).toBe(2);
    expect(before.search).toEqual([goneId]);
    expect(before.mistakeTrades).toBe(1);

    const info = await trades.deleteTrade(goneId);
    expect(info.label).toMatch(/EURUSD long on 2026-03-03/);
    const after = await visible();
    expect(after.facts).toEqual([keepId]);
    expect(after.analyticsTrades).toBe(1);
    expect(after.calendarTrades).toBe(1);
    expect(after.calendarNet).toBeCloseTo(before.calendarNet - goneNet, 2);
    expect(after.reviewTrades).toBe(1);
    expect(after.list).toEqual([keepId]);
    expect(after.search).toEqual([]);
    expect(after.csv).toEqual([keepId]);
    expect(after.backupTrades).toEqual([keepId]);
    expect(after.backupFills).toBe(0);
    expect(after.backupLinks).toBe(0);
    expect(after.mistakeTrades).toBe(0);
    expect(after.detail).toBe(false);

    // Recently deleted lists it; a backup can still include it on request.
    expect((await trades.listDeletedTrades()).map((t) => t.id)).toEqual([goneId]);
    const withDeleted = await exportServer.exportFullBackup({ includeDeleted: true });
    expect((withDeleted.tjTrades as { id: string; deletedAt: string | null }[]).find((t) => t.id === goneId)?.deletedAt).toBeTruthy();
    // Edits, duplicates and publication changes are refused while deleted; deleting twice too.
    await expect(trades.duplicateTrade(goneId)).rejects.toThrow(/no longer exists/);
    await expect(trades.setTradePublication(goneId, "publish")).rejects.toThrow(/no longer exists/);
    await expect(trades.deleteTrade(goneId)).rejects.toThrow(/no longer exists/);
  });

  it("an import row matching the soft-deleted trade is reported, never re-created or restored", async () => {
    const result = await importServer.commitImportBatch({
      assetClass: "forex",
      accountId,
      phaseId: null,
      format: "mt4_forex",
      filename: "again.csv",
      rows: [
        {
          row: 1,
          externalId: "TICKET-9",
          symbol: "EURUSD",
          direction: "long",
          quantity: 1,
          openedAt: new Date("2026-03-03T09:00:00.000Z"),
          closedAt: new Date("2026-03-03T10:00:00.000Z"),
          entryPrice: 1.085,
          exitPrice: 1.0875,
          stopLoss: null,
          takeProfit: null,
          commission: 0,
          financing: 0,
          otherCosts: 0,
          profit: null,
        },
      ],
      mappingErrors: [],
      skippedCount: 0,
    } as Parameters<typeof importServer.commitImportBatch>[0]);
    expect(result.created).toBe(0);
    expect(result.duplicates).toBe(0);
    expect(result.errorDetail[0]?.message).toMatch(/deleted earlier: restore it from Recently deleted, or delete it permanently first/);
    expect((await trades.listDeletedTrades()).map((t) => t.id)).toEqual([goneId]);
  });

  it("undo restores the trade with its fills, details, links and figures", async () => {
    const info = await trades.restoreTrade(goneId);
    expect(info.id).toBe(goneId);
    const detail = await trades.getTradeDetail(goneId);
    expect(detail?.trade.deletedAt).toBeNull();
    expect(detail?.trade.netPnl).toBe(goneNet);
    expect(detail?.executions).toHaveLength(2);
    expect(detail?.media.map((m) => m.mediaId).sort()).toEqual([soloMedia.id, sharedMedia.id].sort());
    expect(detail?.mistakeTagIds).toEqual([tagId]);
    expect(detail?.forex?.pips).toBe(25);
    const v = await visible();
    expect(v.facts).toEqual([keepId, goneId].sort());
    expect(v.analyticsTrades).toBe(2);
    expect(v.reviewTrades).toBe(2);
    expect(v.mistakeTrades).toBe(1);
    expect(await trades.listDeletedTrades()).toEqual([]);
    await expect(trades.restoreTrade(goneId)).rejects.toThrow(/isn't in Recently deleted/);
  });

  it("permanent delete works only from Recently deleted and removes an image only when nothing else uses it", async () => {
    const { schema } = dbmod;
    const db = dbmod.db();
    const { eq } = await import("drizzle-orm");
    await expect(trades.permanentlyDeleteTrade(goneId)).rejects.toThrow(/Only a trade in Recently deleted/);
    await trades.deleteTrade(goneId);
    const result = await trades.permanentlyDeleteTrade(goneId);
    expect(result).toMatchObject({ mediaRemoved: 1, mediaKept: 1 });
    expect(await db.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, goneId))).toHaveLength(0);
    expect(await db.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, goneId))).toHaveLength(0);
    expect(await db.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, goneId))).toHaveLength(0);
    expect(await db.select().from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, goneId))).toHaveLength(0);
    // The image only this trade used is gone, record and bytes; the shared one stays.
    expect(await db.select().from(schema.media).where(eq(schema.media.id, soloMedia.id))).toHaveLength(0);
    expect(await storageMod.storage().get(soloMedia.storageKey)).toBeNull();
    expect(await db.select().from(schema.media).where(eq(schema.media.id, sharedMedia.id))).toHaveLength(1);
    expect((await storageMod.storage().get(sharedMedia.storageKey))?.toString()).toBe("shared");
    await expect(trades.restoreTrade(goneId)).rejects.toThrow(/isn't in Recently deleted/);

    // Now the external id is free again: the same import row creates a trade.
    const again = await importServer.commitImportBatch({
      assetClass: "forex",
      accountId,
      phaseId: null,
      format: "mt4_forex",
      filename: "again.csv",
      rows: [
        {
          row: 1,
          externalId: "TICKET-9",
          symbol: "EURUSD",
          direction: "long",
          quantity: 1,
          openedAt: new Date("2026-03-03T09:00:00.000Z"),
          closedAt: new Date("2026-03-03T10:00:00.000Z"),
          entryPrice: 1.085,
          exitPrice: 1.0875,
          stopLoss: null,
          takeProfit: null,
          commission: 0,
          financing: 0,
          otherCosts: 0,
          profit: null,
        },
      ],
      mappingErrors: [],
      skippedCount: 0,
    } as Parameters<typeof importServer.commitImportBatch>[0]);
    expect(again.created).toBe(1);
  });

  it("purges trades deleted more than 30 days ago, through the permanent delete", async () => {
    await trades.deleteTrade(keepId);
    expect(await trades.purgeDeletedTrades(30, new Date())).toEqual({ purged: 0, mediaRemoved: 0 });
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect((await trades.purgeDeletedTrades(30, later)).purged).toBe(1);
    expect(await trades.listDeletedTrades()).toEqual([]);
  });
});
