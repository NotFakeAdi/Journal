import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass, JournalPublication } from "../constants";
import { isEligible, outcome } from "../calc/metrics";
import { loadTradeFacts, type JournalTradeFact } from "./facts";

/** Daily journal reads for /daily (list + editor). */

export type DailyJournalRow = typeof schema.tjDailyJournals.$inferSelect;

export async function listDailyJournals(filter: { assetClass?: AssetClass; publication?: JournalPublication } = {}): Promise<DailyJournalRow[]> {
  const where = [];
  if (filter.assetClass) where.push(eq(schema.tjDailyJournals.assetClass, filter.assetClass));
  if (filter.publication) where.push(eq(schema.tjDailyJournals.publication, filter.publication));
  return db()
    .select()
    .from(schema.tjDailyJournals)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.tjDailyJournals.journalDate));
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
  net: number;
  r: number | null;
  wins: number;
  losses: number;
  breakevens: number;
};

/** Trades of `date` for `assetClass`, drafts included (an admin view of that day). */
export async function getDailyEditorData(assetClass: AssetClass, date: string): Promise<DailyEditorData> {
  const [journal, trades] = await Promise.all([getDailyJournalRow(assetClass, date), loadTradeFacts({ assetClass, from: date, to: date, includeAll: true })]);
  const eligible = trades.filter((t): t is JournalTradeFact & { net: number } => isEligible(t));
  let net = 0;
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let rSum = 0;
  let rCount = 0;
  for (const t of eligible) {
    net += t.net;
    const o = outcome(t);
    if (o === "win") wins += 1;
    else if (o === "loss") losses += 1;
    else breakevens += 1;
    if (typeof t.r === "number") {
      rSum += t.r;
      rCount += 1;
    }
  }
  return {
    journal,
    trades,
    net: Math.round(net * 100) / 100,
    r: rCount ? Math.round((rSum / rCount) * 100) / 100 : null,
    wins,
    losses,
    breakevens,
  };
}
