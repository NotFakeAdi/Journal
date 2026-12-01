/**
 * Integration tests for the public trading journal against a real
 * PostgreSQL database (same setup as tests/taxonomy.integration.test.ts).
 * Set TEST_DATABASE_URL, or let it derive from DATABASE_URL. Skipped when
 * neither is set.
 *
 * What these prove: draft and archived trades, private notes, external
 * account refs, and private accounts never reach the public read functions
 * in lib/journal/server/public.ts; a "partial" visibility account exposes
 * only the figures its publicFields flags turn on.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

type Dbmod = typeof import("@/db");
type Pub = typeof import("@/lib/journal/server/public");

describe.skipIf(!TEST_URL)("public trading journal (Postgres)", () => {
  let dbmod: Dbmod;
  let pub: Pub;

  let firmId: string;
  let forexInstrumentId: string;
  let publicAccountId: string;
  let partialAccountId: string;
  let privateAccountId: string;
  let phaseId: string;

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
    pub = await import("@/lib/journal/server/public");
  });

  beforeEach(async () => {
    const { sql } = await import("drizzle-orm");
    await dbmod
      .db()
      .execute(
        sql`TRUNCATE tj_reviews, tj_fx_rates, tj_trade_tags, tj_trade_strategies, tj_trade_media, tj_crypto_details, tj_forex_details, tj_trades, tj_account_phases, tj_accounts, tj_strategies, tj_tags, tj_instruments, tj_prop_firms, tj_settings RESTART IDENTITY CASCADE`,
      );

    const [firm] = await dbmod
      .db()
      .insert(dbmod.schema.tjPropFirms)
      .values({ name: "Test Firm", slug: "test-firm" })
      .returning();
    firmId = firm.id;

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
        contractSize: 100000,
      })
      .returning();
    forexInstrumentId = instrument.id;

    const [pubAcc] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({
        slug: "public-account",
        firmId,
        nickname: "Public Account",
        assetClass: "forex",
        startingBalance: 10000,
        currency: "USD",
        visibility: "public",
        externalRef: "ACC-PUBLIC-SECRET",
        notes: "private admin note on public account",
        publicNotes: "This account is shared openly.",
      })
      .returning();
    publicAccountId = pubAcc.id;

    const [partialAcc] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({
        slug: "partial-account",
        firmId,
        nickname: "Partial Account",
        assetClass: "forex",
        startingBalance: 25000,
        recordedBalance: 26500,
        recordedEquity: 26500,
        currency: "USD",
        visibility: "partial",
        publicFields: { balance: true, pnl: true, firm: false, size: false, phase: false, rules: false, trades: true },
        externalRef: "ACC-PARTIAL-SECRET",
      })
      .returning();
    partialAccountId = partialAcc.id;

    const [privAcc] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccounts)
      .values({
        slug: "private-account",
        firmId,
        nickname: "Private Account",
        assetClass: "forex",
        startingBalance: 5000,
        currency: "USD",
        visibility: "private",
        externalRef: "ACC-PRIVATE-SECRET",
      })
      .returning();
    privateAccountId = privAcc.id;

    const [phase] = await dbmod
      .db()
      .insert(dbmod.schema.tjAccountPhases)
      .values({ accountId: partialAccountId, position: 1, name: "Phase 1", status: "active", startingBalance: 25000, rules: {} })
      .returning();
    phaseId = phase.id;
  });

  afterAll(async () => {
    await globalThis.__journalPool?.end();
  });

  async function insertTrade(overrides: Partial<typeof dbmod.schema.tjTrades.$inferInsert>) {
    const [row] = await dbmod
      .db()
      .insert(dbmod.schema.tjTrades)
      .values({
        slug: `trade-${Math.random().toString(36).slice(2, 10)}`,
        assetClass: "forex",
        accountId: publicAccountId,
        instrumentId: forexInstrumentId,
        direction: "long",
        status: "closed",
        publication: "draft",
        tradeDate: "2026-11-10",
        openedAt: new Date("2026-11-10T09:00:00Z"),
        closedAt: new Date("2026-11-10T10:00:00Z"),
        entryPrice: 1.1,
        exitPrice: 1.105,
        quantity: 1,
        currency: "USD",
        netPnl: 500,
        privateNotes: "SECRET_PRIVATE_NOTE_XYZ",
        notes: "Public-facing note",
        lesson: "Public-facing lesson",
        ...overrides,
      })
      .returning();
    return row;
  }

  it("never returns a draft trade from getPublicTradeBySlug, getPublicTradeLog or getDivisionSnapshot", async () => {
    const draft = await insertTrade({ publication: "draft" });

    expect(await pub.loadPublicTradeBySlug("forex", draft.slug)).toBeNull();

    const log = await pub.loadPublicTradeLog("forex", 1, {});
    expect(log.trades.find((t) => t.slug === draft.slug)).toBeUndefined();
    expect(log.total).toBe(0);

    const snapshot = await pub.loadDivisionSnapshot("forex");
    expect(snapshot.trades.find((t) => t.slug === draft.slug)).toBeUndefined();
  });

  it("never returns an archived trade", async () => {
    const archived = await insertTrade({ publication: "archived" });

    expect(await pub.loadPublicTradeBySlug("forex", archived.slug)).toBeNull();
    const log = await pub.loadPublicTradeLog("forex", 1, {});
    expect(log.trades.find((t) => t.slug === archived.slug)).toBeUndefined();
  });

  it("returns a published trade but never its privateNotes, and masks the account/externalRef for a private account", async () => {
    const published = await insertTrade({
      publication: "published",
      accountId: privateAccountId,
      privateNotes: "SECRET_PRIVATE_NOTE_XYZ",
    });

    const detail = await pub.loadPublicTradeBySlug("forex", published.slug);
    expect(detail).not.toBeNull();
    expect(detail).not.toHaveProperty("privateNotes");
    expect(detail).not.toHaveProperty("externalRef");
    expect(JSON.stringify(detail)).not.toContain("SECRET_PRIVATE_NOTE_XYZ");
    expect(JSON.stringify(detail)).not.toContain("ACC-PRIVATE-SECRET");
    // The private account is masked even though the trade itself is published.
    expect(detail!.accountNickname).toBe("Private account");
    expect(detail!.accountSlug).toBeNull();
    expect(detail!.firmName).toBeNull();

    const snapshot = await pub.loadDivisionSnapshot("forex");
    const row = snapshot.trades.find((t) => t.slug === published.slug);
    expect(row?.accountNickname).toBe("Private account");
    expect(row?.accountId).toBe("private");
  });

  it("never lists a private account, and getPublicAccountBySlug returns null for one", async () => {
    const accounts = await pub.loadPublicAccounts();
    expect(accounts.find((a) => a.slug === "private-account")).toBeUndefined();

    const detail = await pub.loadPublicAccountBySlug("private-account");
    expect(detail).toBeNull();
  });

  it("never exposes a private account's externalRef or admin notes through any public function", async () => {
    const accounts = await pub.loadPublicAccounts();
    expect(JSON.stringify(accounts)).not.toContain("ACC-PRIVATE-SECRET");

    const publicDetail = await pub.loadPublicAccountBySlug("public-account");
    expect(publicDetail).not.toBeNull();
    expect(publicDetail).not.toHaveProperty("externalRef");
    expect(publicDetail).not.toHaveProperty("notes");
    expect(JSON.stringify(publicDetail)).not.toContain("ACC-PUBLIC-SECRET");
    expect(JSON.stringify(publicDetail)).not.toContain("private admin note");
  });

  it("a partly-public account exposes only the figures its publicFields flags turn on", async () => {
    await insertTrade({ publication: "published", accountId: partialAccountId, phaseId, netPnl: 250 });
    await insertTrade({ publication: "draft", accountId: partialAccountId, phaseId, netPnl: 9999 });

    const detail = await pub.loadPublicAccountBySlug("partial-account");
    expect(detail).not.toBeNull();
    // Enabled fields: balance, pnl, trades.
    expect(detail!.balance).not.toBeNull();
    expect(detail!.balance!.recordedBalance).toBe(26500);
    expect(detail!.pnl).not.toBeNull();
    // Only the published trade's net counts — the draft trade's 9999 must never leak in.
    expect(detail!.pnl!.net).toBe(250);
    expect(detail!.pnl!.trades).toBe(1);
    expect(detail!.showTrades).toBe(true);
    expect(detail!.trades).toHaveLength(1);
    // Disabled fields: firm, size, phase, rules.
    expect(detail!.firmName).toBeNull();
    expect(detail!.size).toBeNull();
    expect(detail!.phases).toBeNull();
    expect(detail!.currentPhase).toBeNull();
    expect(detail!.rules).toBeNull();
  });

  it("a fully public account exposes every gated figure", async () => {
    await insertTrade({ publication: "published", accountId: publicAccountId, netPnl: 500 });

    const detail = await pub.loadPublicAccountBySlug("public-account");
    expect(detail).not.toBeNull();
    expect(detail!.firmName).toBe("Test Firm");
    expect(detail!.size).not.toBeNull();
    expect(detail!.pnl).not.toBeNull();
    expect(detail!.pnl!.net).toBe(500);
  });

});
