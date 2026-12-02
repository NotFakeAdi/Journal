import "server-only";
import { and, desc, eq, gt, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";
import { isEligible, outcome } from "../calc/metrics";
import { loadJournalSettings } from "./common";
import { loadTradeFacts, type JournalTradeFact } from "./facts";

/** Daily journal reads for /daily (list + editor). Every entry is private. */

export type DailyJournalRow = typeof schema.tjDailyJournals.$inferSelect;

export async function listDailyJournals(filter: { assetClass?: AssetClass } = {}): Promise<DailyJournalRow[]> {
  const where = [];
  if (filter.assetClass) where.push(eq(schema.tjDailyJournals.assetClass, filter.assetClass));
  return db()
    .select()
    .from(schema.tjDailyJournals)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.tjDailyJournals.journalDate));
}

/** The nearest existing entries before/after `date`, for the prev/next-with-content hint on the day picker. */
export async function listAdjacentJournalDates(assetClass: AssetClass, date: string): Promise<{ previous: string | null; next: string | null }> {
  const [[prev], [next]] = await Promise.all([
    db()
      .select({ journalDate: schema.tjDailyJournals.journalDate })
      .from(schema.tjDailyJournals)
      .where(and(eq(schema.tjDailyJournals.assetClass, assetClass), lt(schema.tjDailyJournals.journalDate, date)))
      .orderBy(desc(schema.tjDailyJournals.journalDate))
      .limit(1),
    db()
      .select({ journalDate: schema.tjDailyJournals.journalDate })
      .from(schema.tjDailyJournals)
      .where(and(eq(schema.tjDailyJournals.assetClass, assetClass), gt(schema.tjDailyJournals.journalDate, date)))
      .orderBy(schema.tjDailyJournals.journalDate)
      .limit(1),
  ]);
  return { previous: prev?.journalDate ?? null, next: next?.journalDate ?? null };
}

export async function getDailyJournalRow(assetClass: AssetClass, date: string): Promise<DailyJournalRow | null> {
  const [row] = await db()
    .select()
    .from(schema.tjDailyJournals)
    .where(and(eq(schema.tjDailyJournals.assetClass, assetClass), eq(schema.tjDailyJournals.journalDate, date)))
    .limit(1);
  return row ?? null;
}

export async function getDailyJournalById(id: string): Promise<DailyJournalRow | null> {
  const [row] = await db().select().from(schema.tjDailyJournals).where(eq(schema.tjDailyJournals.id, id)).limit(1);
  return row ?? null;
}

export type DailyEditorData = {
  journal: DailyJournalRow | null;
  trades: JournalTradeFact[];
  /** Net P&L, one figure per currency — trades on this day may span accounts in different currencies. */
  netByCurrency: Record<string, number>;
  r: number | null;
  wins: number;
  losses: number;
  breakevens: number;
};

/** Trades of `date` for `assetClass` (an owner-only view of that day; there is no draft/published split any more). */
export async function getDailyEditorData(assetClass: AssetClass, date: string): Promise<DailyEditorData> {
  const [journal, trades, settings] = await Promise.all([getDailyJournalRow(assetClass, date), loadTradeFacts({ assetClass, from: date, to: date, includeAll: true }), loadJournalSettings()]);
  const opts = { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount };
  const eligible = trades.filter((t): t is JournalTradeFact & { net: number } => isEligible(t));
  const netByCurrency: Record<string, number> = {};
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let rSum = 0;
  let rCount = 0;
  for (const t of eligible) {
    netByCurrency[t.currency] = (netByCurrency[t.currency] ?? 0) + t.net;
    const o = outcome(t, opts);
    if (o === "win") wins += 1;
    else if (o === "loss") losses += 1;
    else breakevens += 1;
    if (typeof t.r === "number") {
      rSum += t.r;
      rCount += 1;
    }
  }
  // Summed unrounded above, rounded once here.
  for (const c of Object.keys(netByCurrency)) netByCurrency[c] = Math.round(netByCurrency[c] * 100) / 100;
  return {
    journal,
    trades,
    netByCurrency,
    r: rCount ? Math.round((rSum / rCount) * 100) / 100 : null,
    wins,
    losses,
    breakevens,
  };
}
