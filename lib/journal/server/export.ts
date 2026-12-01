import "server-only";
import { and, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";

/**
 * Export data layer: raw rows (not the statistics-shaped trade facts) so a
 * CSV/JSON export is a complete record, including fields that never appear
 * in an aggregate. Route handlers under
 * app/admin/(cms)/trading-journal/export/ check the admin session
 * themselves, then call these and format the response.
 */

export type ExportFilter = { assetClass?: AssetClass; accountId?: string; from?: string; to?: string };

export async function exportTrades(filter: ExportFilter = {}): Promise<Record<string, unknown>[]> {
  const t = schema.tjTrades;
  const where = [];
  if (filter.assetClass) where.push(eq(t.assetClass, filter.assetClass));
  if (filter.accountId) where.push(eq(t.accountId, filter.accountId));
  if (filter.from) where.push(gte(t.tradeDate, filter.from));
  if (filter.to) where.push(lte(t.tradeDate, filter.to));

  const rows = await db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      accountNickname: schema.tjAccounts.nickname,
      instrumentSymbol: schema.tjInstruments.symbol,
      direction: t.direction,
      status: t.status,
      publication: t.publication,
      tradeDate: t.tradeDate,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      quantity: t.quantity,
      currency: t.currency,
      grossPnl: t.grossPnl,
      commission: t.commission,
      financing: t.financing,
      otherCosts: t.otherCosts,
      netPnl: t.netPnl,
      pnlSource: t.pnlSource,
      initialRisk: t.initialRisk,
      riskPct: t.riskPct,
      plannedRr: t.plannedRr,
      realizedR: t.realizedR,
      session: t.session,
      timeframe: t.timeframe,
      planFollowed: t.planFollowed,
      followedRules: t.followedRules,
      emotionBefore: t.emotionBefore,
      emotionDuring: t.emotionDuring,
      emotionAfter: t.emotionAfter,
      entryReason: t.entryReason,
      exitReason: t.exitReason,
      notes: t.notes,
      lesson: t.lesson,
      externalId: t.externalId,
      createdAt: t.createdAt,
    })
    .from(t)
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(t.tradeDate);

  return rows.map(serializeDates);
}

export async function exportDailyJournals(assetClass?: AssetClass): Promise<Record<string, unknown>[]> {
  const rows = await db()
    .select()
    .from(schema.tjDailyJournals)
    .where(assetClass ? eq(schema.tjDailyJournals.assetClass, assetClass) : undefined)
    .orderBy(schema.tjDailyJournals.journalDate);
  return rows.map(serializeDates);
}

export async function exportTransactions(): Promise<Record<string, unknown>[]> {
  const rows = await db().select().from(schema.tjTransactions).orderBy(schema.tjTransactions.occurredOn);
  return rows.map(serializeDates);
}

const BACKUP_TABLES = {
  tjPropFirms: schema.tjPropFirms,
  tjInstruments: schema.tjInstruments,
  tjRuleTemplates: schema.tjRuleTemplates,
  tjAccounts: schema.tjAccounts,
  tjAccountPhases: schema.tjAccountPhases,
  tjAccountSnapshots: schema.tjAccountSnapshots,
  tjTransactions: schema.tjTransactions,
  tjStrategies: schema.tjStrategies,
  tjTags: schema.tjTags,
  tjImportBatches: schema.tjImportBatches,
  tjTrades: schema.tjTrades,
  tjForexDetails: schema.tjForexDetails,
  tjCryptoDetails: schema.tjCryptoDetails,
  tjTradeExecutions: schema.tjTradeExecutions,
  tjTradeMedia: schema.tjTradeMedia,
  tjTradeStrategies: schema.tjTradeStrategies,
  tjTradeTags: schema.tjTradeTags,
  tjDailyJournals: schema.tjDailyJournals,
  tjReviews: schema.tjReviews,
  tjFxRates: schema.tjFxRates,
  tjSettings: schema.tjSettings,
} as const;

export async function exportFullBackup(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const [name, table] of Object.entries(BACKUP_TABLES)) {
    const rows = await db().select().from(table as never);
    out[name] = rows.map((r: Record<string, unknown>) => serializeDates(r));
  }
  return out;
}

function serializeDates(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

/** Simple, RFC4180-safe CSV serialization of a flat row shape. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))];
  return lines.join("\r\n");
}
