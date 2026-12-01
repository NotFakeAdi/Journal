/**
 * Import commit/rollback against a real Postgres database. Skipped unless a
 * test database is configured (see tests/taxonomy.integration.test.ts for
 * the same setup).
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

describe.skipIf(!TEST_URL)("import commit and rollback (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let importServer: typeof import("@/lib/journal/server/import");
  let accountId: string;
  let instrumentId: string;
  let createdInstrument = false;
  let batchId: string | undefined;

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
    importServer = await import("@/lib/journal/server/import");
    const { and: andOp, eq: eqOp } = await import("drizzle-orm");

    const [existing] = await dbmod
      .db()
      .select()
      .from(dbmod.schema.tjInstruments)
      .where(andOp(eqOp(dbmod.schema.tjInstruments.assetClass, "forex"), eqOp(dbmod.schema.tjInstruments.symbol, "EURUSD")))
      .limit(1);
    if (existing) {
      instrumentId = existing.id;
    } else {
      const [instrument] = await dbmod
        .db()
        .insert(dbmod.schema.tjInstruments)
        .values({
          assetClass: "forex",
          symbol: "EURUSD",
          baseAsset: "EUR",
          quoteCurrency: "USD",
          marketType: "forex",
          settlementCurrency: "USD",
          contractSize: 100_000,
          pipSize: 0.0001,
        })
        .returning();
      instrumentId = instrument.id;
      createdInstrument = true;
    }

    const [account] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `import-test-${crypto.randomUUID().slice(0, 8)}`, nickname: "Import test account", assetClass: "forex", startingBalance: 100_000, currency: "USD" })
      .returning();
    accountId = account.id;
  });

  afterAll(async () => {
    const { eq } = await import("drizzle-orm");
    if (accountId) {
      await dbmod.db().delete(dbmod.schema.tjTrades).where(eq(dbmod.schema.tjTrades.accountId, accountId));
      await dbmod.db().delete(dbmod.schema.tjAccounts).where(eq(dbmod.schema.tjAccounts.id, accountId));
    }
    if (createdInstrument) await dbmod.db().delete(dbmod.schema.tjInstruments).where(eq(dbmod.schema.tjInstruments.id, instrumentId));
    await globalThis.__journalPool?.end();
  });

  it("creates draft trades once, skipping a repeated import of the same rows", async () => {
    const row = {
      row: 1,
      externalId: "T1001",
      symbol: "EURUSD",
      direction: "long" as const,
      quantity: 1,
      openedAt: new Date("2026-03-20T09:00:00Z"),
      closedAt: new Date("2026-03-20T10:00:00Z"),
      entryPrice: 1.085,
      exitPrice: 1.0875,
      stopLoss: 1.083,
      takeProfit: 1.09,
      commission: -7,
      financing: -1.5,
      otherCosts: null,
      profit: null,
    };

    const first = await importServer.commitImportBatch({
      assetClass: "forex",
      accountId,
      phaseId: null,
      format: "mt4_eurusd",
      filename: "history.csv",
      rows: [row],
      mappingErrors: [],
      skippedCount: 0,
    });
    expect(first.created).toBe(1);
    expect(first.duplicates).toBe(0);
    batchId = first.batchId;

    const { eq } = await import("drizzle-orm");
    const trades = await dbmod.db().select().from(dbmod.schema.tjTrades).where(eq(dbmod.schema.tjTrades.importBatchId, first.batchId));
    expect(trades).toHaveLength(1);
    expect(trades[0].netPnl).toBeCloseTo(250 - 7 - 1.5, 5);
    expect(trades[0].publication).toBe("draft");

    const details = await dbmod.db().select().from(dbmod.schema.tjForexDetails).where(eq(dbmod.schema.tjForexDetails.tradeId, trades[0].id));
    expect(details).toHaveLength(1);
    expect(details[0].pips).toBe(25);

    // Re-importing the same row is recognised as a duplicate and creates nothing new.
    const second = await importServer.commitImportBatch({
      assetClass: "forex",
      accountId,
      phaseId: null,
      format: "mt4_eurusd",
      filename: "history.csv",
      rows: [row],
      mappingErrors: [],
      skippedCount: 0,
    });
    expect(second.created).toBe(0);
    expect(second.duplicates).toBe(1);
  });

  it("removes exactly the batch's trades on rollback", async () => {
    expect(batchId).toBeTruthy();
    const { removed } = await importServer.rollbackImportBatch(batchId as string);
    expect(removed).toBe(1);

    const { eq } = await import("drizzle-orm");
    const remaining = await dbmod.db().select().from(dbmod.schema.tjTrades).where(eq(dbmod.schema.tjTrades.importBatchId, batchId as string));
    expect(remaining).toHaveLength(0);

    const [batch] = await dbmod.db().select().from(dbmod.schema.tjImportBatches).where(eq(dbmod.schema.tjImportBatches.id, batchId as string));
    expect(batch.rolledBackAt).not.toBeNull();
  });

  it("matches broker spellings to configured pairs, sets the session, and reports unknown symbols instead of creating them", async () => {
    const base = {
      row: 1,
      direction: "long" as const,
      quantity: 0.5,
      openedAt: new Date("2026-03-23T14:00:00Z"),
      closedAt: new Date("2026-03-23T15:00:00Z"),
      entryPrice: 1.08,
      exitPrice: 1.081,
      stopLoss: null,
      takeProfit: null,
      commission: 0,
      financing: 0,
      otherCosts: null,
      profit: null,
    };
    const res = await importServer.commitImportBatch({
      assetClass: "forex",
      accountId,
      phaseId: null,
      format: "mt4_forex",
      filename: "mixed.csv",
      rows: [
        { ...base, row: 1, externalId: "S1", symbol: "EURUSD.raw" },
        { ...base, row: 2, externalId: "S2", symbol: "XAUUSD", entryPrice: 2300, exitPrice: 2310 },
      ],
      mappingErrors: [],
      skippedCount: 0,
    });
    expect(res.created).toBe(1);
    expect(res.errors).toBe(1);
    expect(res.errorDetail[0]).toMatchObject({ row: 2 });
    expect(res.errorDetail[0].message).toMatch(/XAUUSD.*not one of your active Forex pairs/);

    const { eq } = await import("drizzle-orm");
    const created = await dbmod.db().select().from(dbmod.schema.tjTrades).where(eq(dbmod.schema.tjTrades.importBatchId, res.batchId));
    expect(created).toHaveLength(1);
    expect(created[0].instrumentId).toBe(instrumentId);
    expect(created[0].session).toBe("overlap"); // 14:00 UTC: London and New York both open
    expect(created[0].grossPnl).toBeCloseTo(50, 6); // 0.0010 × 0.5 × 100,000 USD
    await importServer.rollbackImportBatch(res.batchId);
  });
});
