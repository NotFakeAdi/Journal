import "server-only";
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { mediaUrl } from "@/lib/media/url";
import { economics, type Economics } from "../calc/economics";
import { convertTotals, type Converted } from "../calc/fx";
import type { TransactionKind } from "../constants";
import { JournalError, loadJournalSettings } from "./common";

/**
 * Prop-firm cash flows: purchases, resets, fees, refunds and payouts. Kept
 * apart from trading P&L — see lib/journal/calc/economics.ts for the exact
 * definitions used in the summary.
 */

export type TransactionInput = {
  firmId: string | null;
  accountId: string | null;
  phaseId: string | null;
  kind: TransactionKind;
  amount: number;
  currency: string;
  occurredOn: string;
  payoutSplitPct: number | null;
  receiptId: string | null;
  notes: string;
};

export type TransactionRow = {
  id: string;
  firmId: string | null;
  firmName: string | null;
  accountId: string | null;
  accountNickname: string | null;
  phaseId: string | null;
  phaseName: string | null;
  kind: TransactionKind;
  amount: number;
  currency: string;
  occurredOn: string;
  payoutSplitPct: number | null;
  receiptId: string | null;
  receiptUrl: string | null;
  notes: string;
  createdAt: string;
};

export type TransactionFilter = {
  firmId?: string;
  accountId?: string;
  kind?: TransactionKind;
  from?: string;
  to?: string;
};

type TransactionJoinRow = {
  id: string;
  firmId: string | null;
  firmName: string | null;
  accountId: string | null;
  accountNickname: string | null;
  phaseId: string | null;
  phaseName: string | null;
  kind: string;
  amount: number;
  currency: string;
  occurredOn: string;
  payoutSplitPct: number | null;
  receiptId: string | null;
  receiptKey: string | null;
  notes: string;
  createdAt: Date;
};

function selection() {
  return {
    id: schema.tjTransactions.id,
    firmId: schema.tjTransactions.firmId,
    firmName: schema.tjPropFirms.name,
    accountId: schema.tjTransactions.accountId,
    accountNickname: schema.tjAccounts.nickname,
    phaseId: schema.tjTransactions.phaseId,
    phaseName: schema.tjAccountPhases.name,
    kind: schema.tjTransactions.kind,
    amount: schema.tjTransactions.amount,
    currency: schema.tjTransactions.currency,
    occurredOn: schema.tjTransactions.occurredOn,
    payoutSplitPct: schema.tjTransactions.payoutSplitPct,
    receiptId: schema.tjTransactions.receiptId,
    receiptKey: schema.media.storageKey,
    notes: schema.tjTransactions.notes,
    createdAt: schema.tjTransactions.createdAt,
  };
}

function toRow(row: TransactionJoinRow): TransactionRow {
  return {
    ...row,
    kind: row.kind as TransactionKind,
    receiptUrl: row.receiptKey && row.receiptId ? mediaUrl(row.receiptId) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listTransactions(filter: TransactionFilter = {}): Promise<TransactionRow[]> {
  const where: SQL[] = [];
  if (filter.firmId) where.push(eq(schema.tjTransactions.firmId, filter.firmId));
  if (filter.accountId) where.push(eq(schema.tjTransactions.accountId, filter.accountId));
  if (filter.kind) where.push(eq(schema.tjTransactions.kind, filter.kind));
  if (filter.from) where.push(gte(schema.tjTransactions.occurredOn, filter.from));
  if (filter.to) where.push(lte(schema.tjTransactions.occurredOn, filter.to));
  const rows = await db()
    .select(selection())
    .from(schema.tjTransactions)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjTransactions.firmId))
    .leftJoin(schema.tjAccounts, eq(schema.tjAccounts.id, schema.tjTransactions.accountId))
    .leftJoin(schema.tjAccountPhases, eq(schema.tjAccountPhases.id, schema.tjTransactions.phaseId))
    .leftJoin(schema.media, eq(schema.media.id, schema.tjTransactions.receiptId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.tjTransactions.occurredOn), desc(schema.tjTransactions.createdAt));
  return rows.map(toRow);
}

export async function getTransaction(id: string): Promise<TransactionRow | null> {
  const [row] = await db()
    .select(selection())
    .from(schema.tjTransactions)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjTransactions.firmId))
    .leftJoin(schema.tjAccounts, eq(schema.tjAccounts.id, schema.tjTransactions.accountId))
    .leftJoin(schema.tjAccountPhases, eq(schema.tjAccountPhases.id, schema.tjTransactions.phaseId))
    .leftJoin(schema.media, eq(schema.media.id, schema.tjTransactions.receiptId))
    .where(eq(schema.tjTransactions.id, id))
    .limit(1);
  return row ? toRow(row) : null;
}

export async function createTransaction(input: TransactionInput): Promise<{ id: string }> {
  const [row] = await db()
    .insert(schema.tjTransactions)
    .values({
      firmId: input.firmId,
      accountId: input.accountId,
      phaseId: input.phaseId,
      kind: input.kind,
      amount: Math.abs(input.amount),
      currency: input.currency,
      occurredOn: input.occurredOn,
      payoutSplitPct: input.payoutSplitPct,
      receiptId: input.receiptId,
      notes: input.notes,
    })
    .returning({ id: schema.tjTransactions.id });
  return row;
}

export async function updateTransaction(id: string, input: TransactionInput): Promise<{ id: string }> {
  const [row] = await db()
    .update(schema.tjTransactions)
    .set({
      firmId: input.firmId,
      accountId: input.accountId,
      phaseId: input.phaseId,
      kind: input.kind,
      amount: Math.abs(input.amount),
      currency: input.currency,
      occurredOn: input.occurredOn,
      payoutSplitPct: input.payoutSplitPct,
      receiptId: input.receiptId,
      notes: input.notes,
    })
    .where(eq(schema.tjTransactions.id, id))
    .returning({ id: schema.tjTransactions.id });
  if (!row) throw new JournalError("That transaction no longer exists.");
  return row;
}

export async function deleteTransaction(id: string): Promise<void> {
  const res = await db().delete(schema.tjTransactions).where(eq(schema.tjTransactions.id, id)).returning({ id: schema.tjTransactions.id });
  if (!res.length) throw new JournalError("That transaction no longer exists.");
}

export type EconomicsSummary = {
  byCurrency: Economics[];
  combined: Converted | null;
};

/** Per-currency economics plus, when the journal has manual FX rates for it, a combined total. */
export async function economicsSummary(filter: TransactionFilter = {}): Promise<EconomicsSummary> {
  const rows = await listTransactions(filter);
  const byCurrency = economics(rows.map((r) => ({ kind: r.kind, amount: r.amount, currency: r.currency })));
  if (!byCurrency.length) return { byCurrency, combined: null };
  const settings = await loadJournalSettings();
  const rates = await db()
    .select({ from: schema.tjFxRates.fromCurrency, to: schema.tjFxRates.toCurrency, rate: schema.tjFxRates.rate, asOf: schema.tjFxRates.asOf })
    .from(schema.tjFxRates);
  const combined = convertTotals(byCurrency.map((r) => ({ currency: r.currency, amount: r.netCashFlow })), settings.reportingCurrency, rates);
  return { byCurrency, combined };
}
