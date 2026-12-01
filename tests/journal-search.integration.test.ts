/**
 * Owner search (lib/journal/server/search.ts) against a real PostgreSQL
 * database: finds a unique token across trades, strategies, daily journals
 * and reviews, and treats ILIKE wildcard characters (`%`, `_`) in the query
 * literally rather than as SQL wildcards. Skipped unless a test database is
 * configured (see tests/journal-trades.integration.test.ts).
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

describe.skipIf(!TEST_URL)("journal search (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let trades: typeof import("@/lib/journal/server/trades");
  let instruments: typeof import("@/lib/journal/server/instruments");
  let strategies: typeof import("@/lib/journal/server/strategies");
  let search: typeof import("@/lib/journal/server/search");

  let forexAccountId: string;
  let forexPhaseId: string;
  const createdTradeIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdStrategyIds: string[] = [];
  const createdDailyIds: string[] = [];
  const createdReviewIds: string[] = [];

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
    search = await import("@/lib/journal/server/search");

    await instruments.ensureEurUsdInstrument();

    const [account] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({ slug: `test-search-${suffix()}`, nickname: "Search test", assetClass: "forex", currency: "USD", startingBalance: 100_000 })
      .returning();
    forexAccountId = account.id;
    createdAccountIds.push(account.id);

    const [phase] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccountPhases)
      .values({ accountId: forexAccountId, position: 1, name: "Phase 1", status: "active", startingBalance: 100_000 })
      .returning();
    forexPhaseId = phase.id;
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    if (createdTradeIds.length) await dbmod.db().delete(dbmod.schema.tjTrades).where(inArray(dbmod.schema.tjTrades.id, createdTradeIds));
    if (createdReviewIds.length) await dbmod.db().delete(dbmod.schema.tjReviews).where(inArray(dbmod.schema.tjReviews.id, createdReviewIds));
    if (createdDailyIds.length) await dbmod.db().delete(dbmod.schema.tjDailyJournals).where(inArray(dbmod.schema.tjDailyJournals.id, createdDailyIds));
    if (createdStrategyIds.length) await dbmod.db().delete(dbmod.schema.tjStrategies).where(inArray(dbmod.schema.tjStrategies.id, createdStrategyIds));
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjAccounts).where(inArray(dbmod.schema.tjAccounts.id, createdAccountIds));
    await globalThis.__journalPool?.end();
  });

  async function makeTrade(notes: string) {
    const res = await trades.createForexTrade({
      accountId: forexAccountId,
      phaseId: forexPhaseId,
      direction: "long",
      status: "closed",
      tradeDate: null,
      openedAt: "2026-02-01T09:00:00.000Z",
      closedAt: "2026-02-01T10:00:00.000Z",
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
      thesis: "",
      notes,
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
    createdTradeIds.push(res.id);
    return res;
  }

  it("finds a unique token across trades, strategies, daily journals and reviews", async () => {
    const token = `zzsearch${suffix()}`;

    const trade = await makeTrade(`Clean breakout, lesson: ${token} worked well.`);

    const strategy = await strategies.createStrategy({
      kind: "strategy",
      name: `Strategy ${token}`,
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

    const [daily] = await dbmod
      .db()
      .insert(dbmod.schema.tjDailyJournals)
      .values({ assetClass: "forex", journalDate: "2026-02-02", reflection: `Reflecting on ${token} today.` })
      .returning();
    createdDailyIds.push(daily.id);

    const [review] = await dbmod
      .db()
      .insert(dbmod.schema.tjReviews)
      .values({ kind: "weekly", scope: "forex", periodStart: "2026-02-02", periodEnd: "2026-02-08", slug: `review-${token}`, title: `Week of ${token}` })
      .returning();
    createdReviewIds.push(review.id);

    const results = await search.searchJournal(token);
    const byType = Object.fromEntries(results.map((r) => [r.type, r]));

    expect(byType.trade?.href).toBe(`/forex/trades/${trade.id}`);
    expect(byType.strategy?.title).toBe(`Strategy ${token}`);
    expect(byType.daily?.href).toBe("/daily/forex/2026-02-02");
    expect(byType.review?.title).toBe(`Week of ${token}`);
  });

  it("treats a literal % in the query as a plain character, not a SQL wildcard", async () => {
    const token = suffix();
    const withPercent = await makeTrade(`risk ${token}abc%def-note`);
    const withoutPercent = await makeTrade(`risk ${token}abcXdef-note`);

    const results = await search.searchJournal(`${token}abc%def`);
    const ids = results.filter((r) => r.type === "trade").map((r) => r.href);

    expect(ids).toContain(`/forex/trades/${withPercent.id}`);
    expect(ids).not.toContain(`/forex/trades/${withoutPercent.id}`);
  });

  it("treats a literal _ in the query as a plain character, not a single-char SQL wildcard", async () => {
    const token = suffix();
    const withUnderscore = await makeTrade(`risk ${token}abc_def-note`);
    const withoutUnderscore = await makeTrade(`risk ${token}abcXdef-note`);

    const results = await search.searchJournal(`${token}abc_def`);
    const ids = results.filter((r) => r.type === "trade").map((r) => r.href);

    expect(ids).toContain(`/forex/trades/${withUnderscore.id}`);
    expect(ids).not.toContain(`/forex/trades/${withoutUnderscore.id}`);
  });
});

function suffix(): string {
  return Math.random().toString(36).slice(2, 10);
}
