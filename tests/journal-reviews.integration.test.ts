/**
 * Reviews against a real PostgreSQL database (journal_test): create/open is
 * idempotent on (kind, scope, period_start), the reflection upsert never
 * duplicates, completion is allowed only after the period has ended
 * (server-enforced), reopen and delete, and the computed report reads the
 * trades of the period. Skipped unless a test database is configured.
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

function suffix(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** A random Monday in the 1990s, so runs (and other suites) never share a period. */
function randomMonday(): string {
  const d = new Date("1990-01-01T00:00:00Z"); // a Monday
  d.setUTCDate(d.getUTCDate() + 7 * Math.floor(Math.random() * 500));
  return d.toISOString().slice(0, 10);
}

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe.skipIf(!TEST_URL)("trading journal: reviews (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let reviews: typeof import("@/lib/journal/server/reviews");
  let common: typeof import("@/lib/journal/server/common");
  let monday: string;
  let accountId: string;
  let tradeId: string;
  let tagId: string;
  const createdReviewIds = new Set<string>();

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
    reviews = await import("@/lib/journal/server/reviews");
    common = await import("@/lib/journal/server/common");
    const instruments = await import("@/lib/journal/server/instruments");
    const { and, eq } = await import("drizzle-orm");

    monday = randomMonday();
    const s = dbmod.schema;
    for (const kind of ["weekly", "monthly"]) {
      for (const start of [monday, `${monday.slice(0, 7)}-01`]) {
        await dbmod
          .db()
          .delete(s.tjReviews)
          .where(and(eq(s.tjReviews.kind, kind), eq(s.tjReviews.scope, "forex"), eq(s.tjReviews.periodStart, start)));
      }
    }

    const eurusd = await instruments.ensureEurUsdInstrument();
    const [account] = await dbmod
      .db()
      .insert(s.tjAccounts)
      .values({ slug: `test-review-${suffix()}`, nickname: "Review test", assetClass: "forex", currency: "USD", startingBalance: 100_000 })
      .returning();
    accountId = account.id;
    const [tag] = await dbmod.db().insert(s.tjTags).values({ kind: "mistake", name: `Review mistake ${suffix()}`, slug: `review-mistake-${suffix()}` }).returning();
    tagId = tag.id;
    const tradeDate = addDays(monday, 1); // Tuesday
    const [trade] = await dbmod
      .db()
      .insert(s.tjTrades)
      .values({
        slug: `review-trade-${suffix()}`,
        assetClass: "forex",
        accountId,
        instrumentId: eurusd.id,
        direction: "long",
        status: "closed",
        tradeDate,
        openedAt: new Date(`${tradeDate}T09:00:00Z`),
        closedAt: new Date(`${tradeDate}T11:00:00Z`),
        entryPrice: 1.1,
        exitPrice: 1.102,
        quantity: 1,
        currency: "USD",
        grossPnl: 200,
        netPnl: 193,
        commission: 7,
        initialRisk: 100,
        realizedR: 1.93,
        planFollowed: "partial",
        followedRules: true,
        executionRating: 4,
        disciplineRating: 3,
      })
      .returning();
    tradeId = trade.id;
    await dbmod.db().insert(s.tjTradeTags).values({ tradeId, tagId });
  });

  afterAll(async () => {
    const { eq, inArray } = await import("drizzle-orm");
    const s = dbmod.schema;
    if (createdReviewIds.size) await dbmod.db().delete(s.tjReviews).where(inArray(s.tjReviews.id, [...createdReviewIds]));
    if (tradeId) await dbmod.db().delete(s.tjTrades).where(eq(s.tjTrades.id, tradeId));
    if (tagId) await dbmod.db().delete(s.tjTags).where(eq(s.tjTags.id, tagId));
    if (accountId) await dbmod.db().delete(s.tjAccounts).where(eq(s.tjAccounts.id, accountId));
    await globalThis.__journalPool?.end();
  });

  it("creates a review once per (kind, scope, period start), even when opened twice at the same time", async () => {
    const [a, b] = await Promise.all([reviews.ensureReview("weekly", "forex", monday), reviews.ensureReview("weekly", "forex", monday)]);
    createdReviewIds.add(a.row.id);
    expect(a.row.id).toBe(b.row.id);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    expect(a.row.periodEnd).toBe(addDays(monday, 6));
    const again = await reviews.ensureReview("weekly", "forex", monday);
    expect(again).toMatchObject({ created: false, row: { id: a.row.id } });
    const listed = (await reviews.listReviews({ kind: "weekly", scope: "forex" })).filter((r) => r.periodStart === monday);
    expect(listed).toHaveLength(1);
  });

  it("upserts the reflection without duplicating, keeping only the kind's sections, text as written", async () => {
    const first = await reviews.upsertReflection({ kind: "weekly", scope: "forex", periodStart: monday, reflection: { wentWell: "  Patience.\n" } });
    const second = await reviews.upsertReflection({ kind: "weekly", scope: "forex", periodStart: monday, reflection: { wentWell: "  Patience.\n", biggestLesson: "Wait for the close", bogus: "dropped" } });
    expect(second.row.id).toBe(first.row.id);
    expect(second.created).toBe(false);
    expect(second.row.reflection).toEqual({ wentWell: "  Patience.\n", biggestLesson: "Wait for the close" });
    const byPeriod = await reviews.getReviewByPeriod("weekly", "forex", monday);
    expect(byPeriod?.id).toBe(first.row.id);
  });

  it("rejects a start that is not a period start, and future periods", async () => {
    await expect(reviews.ensureReview("weekly", "forex", addDays(monday, 2))).rejects.toThrow(common.JournalError);
    await expect(reviews.ensureReview("monthly", "forex", addDays(`${monday.slice(0, 7)}-01`, 1))).rejects.toThrow(common.JournalError);
    await expect(reviews.ensureReview("weekly", "forex", monday, new Date(`${addDays(monday, -3)}T12:00:00Z`))).rejects.toThrow(/not started/);
  });

  it("allows completion only after the period has ended, then locks the reflection until reopened", async () => {
    const row = await reviews.getReviewByPeriod("weekly", "forex", monday);
    expect(row).not.toBeNull();
    const id = row!.id;
    // Saturday and Sunday of the week itself: provisional, cannot complete.
    await expect(reviews.markComplete(id, new Date(`${addDays(monday, 5)}T12:00:00Z`))).rejects.toThrow(/after its period has ended/);
    await expect(reviews.markComplete(id, new Date(`${addDays(monday, 6)}T12:00:00Z`))).rejects.toThrow(common.JournalError);
    expect((await reviews.getReview(id))?.completedAt).toBeNull();

    const done = await reviews.markComplete(id, new Date(`${addDays(monday, 8)}T12:00:00Z`));
    expect(done.completedAt).toBeInstanceOf(Date);
    await expect(reviews.upsertReflection({ kind: "weekly", scope: "forex", periodStart: monday, reflection: { general: "x" } })).rejects.toThrow(/Reopen/);

    const timeline = await reviews.getReviewTimeline("weekly", "forex");
    expect(timeline.entries.find((e) => e.periodStart === monday)?.state).toBe("complete");

    const reopened = await reviews.reopenReview(id);
    expect(reopened.completedAt).toBeNull();
    const saved = await reviews.upsertReflection({ kind: "weekly", scope: "forex", periodStart: monday, reflection: { general: "Reopened" } });
    expect(saved.row.reflection).toEqual({ general: "Reopened" });
    expect(saved.row.periodStart).toBe(monday);
    expect(saved.row.periodEnd).toBe(addDays(monday, 6));
  });

  it("computes the report from the period's trades, ratings and mistake tags included", async () => {
    const data = await reviews.getReviewReport("weekly", "forex", monday);
    const r = data.report;
    expect(r.status).toBe("ended");
    expect(r.overall.trades).toBe(1);
    expect(r.overall.pnl).toEqual([expect.objectContaining({ currency: "USD", net: 193 })]);
    expect(r.overall.totalR).toBe(1.93);
    expect(r.overall.profitFactor).toEqual([{ currency: "USD", value: null }]);
    expect(r.execution.executionRating).toEqual({ average: 4, rated: 1 });
    expect(r.execution.disciplineRating).toEqual({ average: 3, rated: 1 });
    expect(r.execution.plan).toMatchObject({ partial: 1, rate: 0 });
    expect(r.execution.mistakes).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r); // serializable

    // Seen from within the week (Monday noon), the trade on Tuesday is not included yet.
    const early = await reviews.getReviewReport("weekly", "forex", monday, new Date(`${monday}T12:00:00Z`));
    expect(early.report.status).toBe("provisional");
    expect(early.report.overall.trades).toBe(0);
  });

  it("deletes a review", async () => {
    const monthStart = `${monday.slice(0, 7)}-01`;
    const { row } = await reviews.ensureReview("monthly", "forex", monthStart);
    createdReviewIds.add(row.id);
    expect(row.periodStart).toBe(monthStart);
    await reviews.deleteReview(row.id);
    expect(await reviews.getReview(row.id)).toBeNull();
    await expect(reviews.deleteReview(row.id)).rejects.toThrow(common.JournalError);
  });
});
