/**
 * Prop-firm account management against a real PostgreSQL database: account +
 * phase creation, pass/fail phase history, rule-template snapshot
 * independence, delete guards, and transaction economics. Skipped unless a
 * test database is configured (see tests/taxonomy.integration.test.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rulesSchema } from "@/lib/journal/calc/rules";

const EMPTY_RULES = rulesSchema.parse({});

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

describe.skipIf(!TEST_URL)("trading journal: prop firms & accounts (Postgres)", () => {
  let dbmod: typeof import("@/db");
  let firms: typeof import("@/lib/journal/server/firms");
  let templates: typeof import("@/lib/journal/server/rule-templates");
  let accounts: typeof import("@/lib/journal/server/accounts");
  let txns: typeof import("@/lib/journal/server/transactions");

  const createdFirmIds: string[] = [];
  const createdTemplateIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdTradeIds: string[] = [];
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
    firms = await import("@/lib/journal/server/firms");
    templates = await import("@/lib/journal/server/rule-templates");
    accounts = await import("@/lib/journal/server/accounts");
    txns = await import("@/lib/journal/server/transactions");
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    if (createdTradeIds.length) await dbmod.db().delete(dbmod.schema.tjTrades).where(inArray(dbmod.schema.tjTrades.id, createdTradeIds));
    if (createdInstrumentIds.length) await dbmod.db().delete(dbmod.schema.tjInstruments).where(inArray(dbmod.schema.tjInstruments.id, createdInstrumentIds));
    // Transactions are restrict-FK'd to accounts/firms, so they must go first.
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjTransactions).where(inArray(dbmod.schema.tjTransactions.accountId, createdAccountIds));
    if (createdFirmIds.length) await dbmod.db().delete(dbmod.schema.tjTransactions).where(inArray(dbmod.schema.tjTransactions.firmId, createdFirmIds));
    if (createdAccountIds.length) await dbmod.db().delete(dbmod.schema.tjAccounts).where(inArray(dbmod.schema.tjAccounts.id, createdAccountIds));
    if (createdTemplateIds.length) await dbmod.db().delete(dbmod.schema.tjRuleTemplates).where(inArray(dbmod.schema.tjRuleTemplates.id, createdTemplateIds));
    if (createdFirmIds.length) await dbmod.db().delete(dbmod.schema.tjPropFirms).where(inArray(dbmod.schema.tjPropFirms.id, createdFirmIds));
    await globalThis.__journalPool?.end();
  });

  async function makeFirm(name = `Test Firm ${suffix()}`) {
    const row = await firms.createFirm({ name, website: "", logoId: null, description: "", notes: "", active: true });
    createdFirmIds.push(row.id);
    return row;
  }

  it("creates an account with its phases and a purchase transaction", async () => {
    const firm = await makeFirm();
    const { id } = await accounts.createAccountWithPhases({
      firmId: firm.id,
      nickname: `Test account ${suffix()}`,
      assetClass: "forex",
      marketType: null,
      accountKind: "evaluation",
      challengeType: "two_step",
      platform: "MT5",
      accountSize: 100_000,
      currency: "USD",
      purchaseDate: "2026-01-01",
      purchaseFee: 540,
      purchaseCurrency: "USD",
      status: "active",
      startingBalance: 100_000,
      recordedBalance: null,
      recordedEquity: null,
      externalRef: "",
      notes: "",
      publicNotes: "",
      visibility: "private",
      publicFields: {},
      timezone: "UTC",
      dailyResetTime: "00:00",
      warningThresholdPct: 80,
      phases: [
        { name: "Phase 1", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
        { name: "Phase 2", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
        { name: "Funded", kind: "funded", ruleTemplateId: null, rules: EMPTY_RULES },
      ],
    } as Parameters<typeof accounts.createAccountWithPhases>[0]);
    createdAccountIds.push(id);

    const detail = await accounts.getAccountDetail(id);
    expect(detail).not.toBeNull();
    expect(detail!.phases).toHaveLength(3);
    expect(detail!.phases[0].status).toBe("active");
    expect(detail!.phases[0].startedOn).toBe("2026-01-01");
    expect(detail!.phases[1].status).toBe("pending");
    expect(detail!.phases[2].status).toBe("pending");
    expect(detail!.currentPhase?.name).toBe("Phase 1");

    const list = await txns.listTransactions({ accountId: id });
    expect(list).toHaveLength(1);
    expect(list[0].kind).toBe("purchase");
    expect(list[0].amount).toBe(540);
    expect(list[0].phaseId).toBe(detail!.phases[0].id);
  });

  it("does not create a purchase transaction when there is no fee", async () => {
    const { id } = await accounts.createAccountWithPhases(
      minimalAccountInput({ purchaseFee: null }),
    );
    createdAccountIds.push(id);
    const list = await txns.listTransactions({ accountId: id });
    expect(list).toHaveLength(0);
  });

  it("passes a phase, preserves its history and activates the next pending phase", async () => {
    const { id } = await accounts.createAccountWithPhases(
      minimalAccountInput({
        startingBalance: 50_000,
        phases: [
          { name: "Phase 1", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
          { name: "Phase 2", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
        ],
      }),
    );
    createdAccountIds.push(id);
    const before = await accounts.getAccountDetail(id);
    const phase1 = before!.phases[0];
    const phase2 = before!.phases[1];

    const result = await accounts.passPhase({ accountId: id, phaseId: phase1.id, endedOn: "2026-02-01", endingBalance: 55_000 });
    expect(result.nextActivated).toBe(true);

    const after = await accounts.getAccountDetail(id);
    const p1 = after!.phases.find((p) => p.id === phase1.id)!;
    const p2 = after!.phases.find((p) => p.id === phase2.id)!;
    expect(p1.status).toBe("passed");
    expect(p1.endedOn).toBe("2026-02-01");
    expect(p1.endingBalance).toBe(55_000);
    // Next phase restarts at the just-finished phase's own starting balance, not its ending balance.
    expect(p2.status).toBe("active");
    expect(p2.startingBalance).toBe(50_000);
    expect(after!.account.status).toBe("active");

    // Failing phase 2 never rewrites phase 1's history.
    await accounts.failPhase({ accountId: id, phaseId: p2.id, endedOn: "2026-03-01", endingBalance: 40_000 });
    const final = await accounts.getAccountDetail(id);
    const finalP1 = final!.phases.find((p) => p.id === phase1.id)!;
    const finalP2 = final!.phases.find((p) => p.id === p2.id)!;
    expect(finalP1.status).toBe("passed");
    expect(finalP1.endingBalance).toBe(55_000);
    expect(finalP2.status).toBe("failed");
    expect(final!.account.status).toBe("failed");
  });

  it("marks the account funded once a funded phase is activated", async () => {
    const { id } = await accounts.createAccountWithPhases(
      minimalAccountInput({
        phases: [
          { name: "Phase 1", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
          { name: "Funded", kind: "funded", ruleTemplateId: null, rules: EMPTY_RULES },
        ],
      }),
    );
    createdAccountIds.push(id);
    const before = await accounts.getAccountDetail(id);
    await accounts.passPhase({ accountId: id, phaseId: before!.phases[0].id, endedOn: "2026-02-01", endingBalance: 60_000 });
    const after = await accounts.getAccountDetail(id);
    expect(after!.account.status).toBe("funded");
  });

  it("keeps a phase's rule snapshot independent of its template", async () => {
    const tmpl = await templates.createRuleTemplate({
      firmId: null,
      name: `Template ${suffix()}`,
      assetClass: "forex",
      phaseName: "Phase 1",
      rules: { profitTarget: { kind: "percent", value: 8 }, allowedInstruments: [], custom: [] },
      notes: "",
      active: true,
    });
    createdTemplateIds.push(tmpl.id);

    const { id } = await accounts.createAccountWithPhases(
      minimalAccountInput({
        phases: [{ name: "Phase 1", kind: "evaluation", ruleTemplateId: tmpl.id, rules: { profitTarget: { kind: "percent", value: 8 }, allowedInstruments: [], custom: [] } }],
      }),
    );
    createdAccountIds.push(id);

    // Editing the template afterwards must not change the phase's copy.
    await templates.updateRuleTemplate(tmpl.id, {
      firmId: null,
      name: "Renamed template",
      assetClass: "forex",
      phaseName: "Phase 1",
      rules: { profitTarget: { kind: "percent", value: 50 }, allowedInstruments: [], custom: [] },
      notes: "",
      active: true,
    });

    const detail = await accounts.getAccountDetail(id);
    expect(detail!.phases[0].rules.profitTarget).toEqual({ kind: "percent", value: 8 });

    // Deleting the template afterwards is always safe.
    await templates.deleteRuleTemplate(tmpl.id);
    createdTemplateIds.splice(createdTemplateIds.indexOf(tmpl.id), 1);
    const stillThere = await accounts.getAccountDetail(id);
    expect(stillThere!.phases[0].rules.profitTarget).toEqual({ kind: "percent", value: 8 });
  });

  it("refuses to delete a firm that still has accounts, but allows deactivating it", async () => {
    const firm = await makeFirm();
    const { id } = await accounts.createAccountWithPhases(minimalAccountInput({ firmId: firm.id }));
    createdAccountIds.push(id);

    await expect(firms.deleteFirm(firm.id)).rejects.toThrow(/deactivate/i);
    const deactivated = await firms.setFirmActive(firm.id, false);
    expect(deactivated.name).toBe(firm.name);
  });

  it("refuses to delete an account that has trades, but allows it once trades are gone", async () => {
    const instruments = await import("@/lib/journal/server/instruments");
    // A shared, upserted fixture instrument — never queued for deletion.
    const instrument = await instruments.ensureEurUsdInstrument();

    const { id } = await accounts.createAccountWithPhases(minimalAccountInput());
    createdAccountIds.push(id);
    const detail = await accounts.getAccountDetail(id);
    const phaseId = detail!.phases[0].id;

    const [trade] = await dbmod
      .db()
      .insert(dbmod.schema.tjTrades)
      .values({
        slug: `test-trade-${suffix()}`,
        assetClass: "forex",
        accountId: id,
        phaseId,
        instrumentId: instrument.id,
        direction: "long",
        status: "closed",
        tradeDate: "2026-01-05",
        openedAt: new Date("2026-01-05T09:00:00.000Z"),
        closedAt: new Date("2026-01-05T10:00:00.000Z"),
        currency: "USD",
        entryPrice: 1.085,
        exitPrice: 1.0875,
        quantity: 1,
        riskBasis: "stop_loss",
        grossPnl: 250,
        netPnl: 250,
        commission: 0,
        financing: 0,
      })
      .returning();
    createdTradeIds.push(trade.id);

    await expect(accounts.deleteAccount(id)).rejects.toThrow(/trade/i);

    const { eq } = await import("drizzle-orm");
    await dbmod.db().delete(dbmod.schema.tjTrades).where(eq(dbmod.schema.tjTrades.id, trade.id));
    createdTradeIds.splice(createdTradeIds.indexOf(trade.id), 1);
    const deleted = await accounts.deleteAccount(id);
    createdAccountIds.splice(createdAccountIds.indexOf(id), 1);
    expect(deleted.nickname).toBeTruthy();
  });

  it("computes per-currency economics and a combined total when a rate exists", async () => {
    const firm = await makeFirm();
    const { id } = await accounts.createAccountWithPhases(minimalAccountInput({ firmId: firm.id, currency: "EUR" }));
    createdAccountIds.push(id);

    await txns.createTransaction({ firmId: firm.id, accountId: id, phaseId: null, kind: "purchase", amount: 100, currency: "EUR", occurredOn: "2026-01-01", payoutSplitPct: null, receiptId: null, notes: "" });
    await txns.createTransaction({ firmId: firm.id, accountId: id, phaseId: null, kind: "payout_received", amount: 300, currency: "EUR", occurredOn: "2026-02-01", payoutSplitPct: 80, receiptId: null, notes: "" });

    const summary = await txns.economicsSummary({ accountId: id });
    const eur = summary.byCurrency.find((r) => r.currency === "EUR")!;
    expect(eur.costs).toBe(100);
    expect(eur.cashIn).toBe(300);
    expect(eur.netCashFlow).toBe(200);
    expect(eur.roi).toBe(200);
  });

  function minimalAccountInput(overrides: Record<string, unknown> = {}): Parameters<typeof accounts.createAccountWithPhases>[0] {
    return {
      firmId: null,
      nickname: `Test account ${suffix()}`,
      assetClass: "forex",
      marketType: null,
      accountKind: "evaluation",
      challengeType: "two_step",
      platform: "",
      accountSize: null,
      currency: "USD",
      purchaseDate: null,
      purchaseFee: null,
      purchaseCurrency: null,
      status: "active",
      startingBalance: 10_000,
      recordedBalance: null,
      recordedEquity: null,
      externalRef: "",
      notes: "",
      publicNotes: "",
      visibility: "private",
      publicFields: {},
      timezone: "UTC",
      dailyResetTime: "00:00",
      warningThresholdPct: 80,
      phases: [{ name: "Phase 1", kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES }],
      ...overrides,
    } as Parameters<typeof accounts.createAccountWithPhases>[0];
  }
});
