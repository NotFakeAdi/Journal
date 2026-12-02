import "server-only";
import { and, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";
import { isEligible, outcome, type MetricOptions } from "../calc/metrics";
import { addDays, monthEnd as calcMonthEnd, weekStart } from "../calc/time";
import { loadJournalSettings } from "./common";
import { loadTradeFacts, type JournalTradeFact } from "./facts";

/**
 * Calendar reads for /forex/calendar and /crypto/calendar: a Mon–Sun month
 * grid of net P&L, trade counts and daily R, built from loadTradeFacts
 * (closed trades, bucketed by each trade's own trade date — never
 * recomputed from a time zone, since the trade date is the trading day of
 * record), plus whether a daily journal exists for each day.
 */

export type CalendarFilter = { accountId?: string; firmId?: string; phaseId?: string };

export type CalendarDay = {
  date: string;
  inMonth: boolean;
  net: number;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  r: number | null;
  hasJournal: boolean;
  /** Trades opened that day and still open: shown on the calendar, never in P&L or counts. */
  open: number;
};

export type CalendarWeek = { days: CalendarDay[]; total: { net: number; trades: number; r: number | null; open: number } };

export type CalendarMonth = {
  year: number;
  month: number;
  from: string;
  to: string;
  weeks: CalendarWeek[];
  monthTotal: { net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null; open: number };
};

const pad2 = (n: number) => String(n).padStart(2, "0");

const money = (v: number) => Math.round(v * 100) / 100;

/** Count of still-open trades per trade date (facts must be loaded with includeAll). */
function openByDate(facts: { tradeDate: string; status: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of facts) if (f.status === "open") out.set(f.tradeDate, (out.get(f.tradeDate) ?? 0) + 1);
  return out;
}

/** The shared win/loss/breakeven call (calc/metrics outcome()) with the saved breakeven settings. */
const classify = (net: number, r: number | null, opts: MetricOptions) => outcome({ net, r }, opts);

/**
 * Pure grid builder: given the trades already loaded for the grid's date
 * range (closed, eligible ones) and the set of dates with a daily journal,
 * builds the Mon–Sun week grid and the month/week totals. Takes no database
 * dependency, so it is unit-testable directly. `opts` are the saved breakeven
 * settings (breakevenR / breakevenAmount). Money is summed unrounded and
 * rounded once per figure.
 */
export function buildCalendarGrid(
  year: number,
  month: number,
  trades: { tradeDate: string; net: number; r: number | null }[],
  journalDates: Set<string>,
  opts: MetricOptions = {},
  openByDate: Map<string, number> = new Map(),
): CalendarMonth {
  const monthStartKey = `${year}-${pad2(month)}-01`;
  const monthEndKey = calcMonthEnd(monthStartKey);
  const gridStart = weekStart(monthStartKey);
  const gridEnd = addDays(weekStart(monthEndKey), 6);

  const byDate = new Map<string, { net: number; r: number | null }[]>();
  for (const t of trades) {
    const list = byDate.get(t.tradeDate) ?? [];
    list.push({ net: t.net, r: t.r });
    byDate.set(t.tradeDate, list);
  }

  const weeks: CalendarWeek[] = [];
  let monthNet = 0;
  let monthTrades = 0;
  let monthOpen = 0;
  let monthWins = 0;
  let monthLosses = 0;
  let monthBreakevens = 0;
  let monthR = 0;
  let monthRCount = 0;

  for (let wStart = gridStart; wStart <= gridEnd; wStart = addDays(wStart, 7)) {
    const days: CalendarDay[] = [];
    let weekNet = 0;
    let weekTrades = 0;
    let weekOpen = 0;
    let weekR = 0;
    let weekRCount = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(wStart, i);
      const dayTrades = byDate.get(date) ?? [];
      let net = 0;
      let wins = 0;
      let losses = 0;
      let breakevens = 0;
      let rSum = 0;
      let rCount = 0;
      for (const t of dayTrades) {
        net += t.net;
        const o = classify(t.net, t.r, opts);
        if (o === "win") wins += 1;
        else if (o === "loss") losses += 1;
        else breakevens += 1;
        if (typeof t.r === "number") {
          rSum += t.r;
          rCount += 1;
        }
      }
      const r = rCount ? Math.round((rSum / rCount) * 100) / 100 : null;
      const inMonth = date >= monthStartKey && date <= monthEndKey;
      const open = openByDate.get(date) ?? 0;
      weekOpen += open;
      if (inMonth) monthOpen += open;
      days.push({ date, inMonth, net: money(net), trades: dayTrades.length, wins, losses, breakevens, r, hasJournal: journalDates.has(date), open });
      weekNet += net;
      weekTrades += dayTrades.length;
      if (inMonth) {
        monthNet += net;
        monthTrades += dayTrades.length;
        monthWins += wins;
        monthLosses += losses;
        monthBreakevens += breakevens;
        if (rCount) {
          monthR += rSum;
          monthRCount += rCount;
        }
      }
      if (rCount) {
        weekR += rSum;
        weekRCount += rCount;
      }
    }
    weeks.push({ days, total: { net: money(weekNet), trades: weekTrades, r: weekRCount ? Math.round((weekR / weekRCount) * 100) / 100 : null, open: weekOpen } });
  }

  return {
    year,
    month,
    from: gridStart,
    to: gridEnd,
    weeks,
    monthTotal: {
      open: monthOpen,
      net: money(monthNet),
      trades: monthTrades,
      wins: monthWins,
      losses: monthLosses,
      breakevens: monthBreakevens,
      r: monthRCount ? Math.round((monthR / monthRCount) * 100) / 100 : null,
    },
  };
}

export async function loadCalendarMonth(assetClass: AssetClass, year: number, month: number, filter: CalendarFilter = {}): Promise<CalendarMonth> {
  const monthStartKey = `${year}-${pad2(month)}-01`;
  const monthEndKey = calcMonthEnd(monthStartKey);
  const gridStart = weekStart(monthStartKey);
  const gridEnd = addDays(weekStart(monthEndKey), 6);

  const [facts, journalRows] = await Promise.all([
    loadTradeFacts({
      assetClass,
      from: gridStart,
      to: gridEnd,
      // Open trades too: they're marked on their day; isEligible() keeps them out of every figure.
      includeAll: true,
      accountIds: filter.accountId ? [filter.accountId] : undefined,
      firmId: filter.firmId,
      phaseId: filter.phaseId,
    }),
    db()
      .select({ journalDate: schema.tjDailyJournals.journalDate })
      .from(schema.tjDailyJournals)
      .where(and(eq(schema.tjDailyJournals.assetClass, assetClass), gte(schema.tjDailyJournals.journalDate, gridStart), lte(schema.tjDailyJournals.journalDate, gridEnd))),
  ]);

  const eligible = facts.filter((t): t is JournalTradeFact & { net: number } => isEligible(t));
  const journalDates = new Set(journalRows.map((r) => r.journalDate));
  const settings = await loadJournalSettings();
  return buildCalendarGrid(year, month, eligible, journalDates, { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount }, openByDate(facts));
}

export type DayDetail = {
  date: string;
  trades: JournalTradeFact[];
  journal: { id: string; publication: string } | null;
};

/* ------------------------------ Combined (All) ----------------------------- */

export type CombinedCalendarDay = {
  date: string;
  inMonth: boolean;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  r: number | null;
  /** Net P&L split by currency — never summed across currencies. */
  byCurrency: { currency: string; net: number }[];
  hasJournal: boolean;
  /** Still-open trades opened that day (not in P&L or counts). */
  open: number;
};

export type CombinedCalendarWeek = { days: CombinedCalendarDay[]; total: { trades: number; r: number | null; byCurrency: { currency: string; net: number }[]; open: number } };

export type CombinedCalendarMonth = {
  year: number;
  month: number;
  from: string;
  to: string;
  weeks: CombinedCalendarWeek[];
  monthTotal: { trades: number; wins: number; losses: number; breakevens: number; r: number | null; byCurrency: { currency: string; net: number }[]; open: number };
};

/** Same grid as buildCalendarGrid, but keeps money split by currency instead of summing it (Forex and Crypto combined). */
export function buildCombinedCalendarGrid(
  year: number,
  month: number,
  trades: { tradeDate: string; net: number; currency: string; r: number | null }[],
  journalDates: Set<string>,
  opts: MetricOptions = {},
  openByDate: Map<string, number> = new Map(),
): CombinedCalendarMonth {
  const monthStartKey = `${year}-${pad2(month)}-01`;
  const monthEndKey = calcMonthEnd(monthStartKey);
  const gridStart = weekStart(monthStartKey);
  const gridEnd = addDays(weekStart(monthEndKey), 6);

  const byDate = new Map<string, { net: number; currency: string; r: number | null }[]>();
  for (const t of trades) {
    const list = byDate.get(t.tradeDate) ?? [];
    list.push({ net: t.net, currency: t.currency, r: t.r });
    byDate.set(t.tradeDate, list);
  }

  // Raw sums; rounded once when turned into rows.
  const addCurrency = (acc: Map<string, number>, currency: string, net: number) => acc.set(currency, (acc.get(currency) ?? 0) + net);
  const toRows = (acc: Map<string, number>) => [...acc.entries()].map(([currency, net]) => ({ currency, net: money(net) }));

  const weeks: CombinedCalendarWeek[] = [];
  let monthTrades = 0;
  let monthOpen = 0;
  let monthWins = 0;
  let monthLosses = 0;
  let monthBreakevens = 0;
  let monthR = 0;
  let monthRCount = 0;
  const monthByCurrency = new Map<string, number>();

  for (let wStart = gridStart; wStart <= gridEnd; wStart = addDays(wStart, 7)) {
    const days: CombinedCalendarDay[] = [];
    let weekTrades = 0;
    let weekOpen = 0;
    let weekR = 0;
    let weekRCount = 0;
    const weekByCurrency = new Map<string, number>();
    for (let i = 0; i < 7; i++) {
      const date = addDays(wStart, i);
      const dayTrades = byDate.get(date) ?? [];
      let wins = 0;
      let losses = 0;
      let breakevens = 0;
      let rSum = 0;
      let rCount = 0;
      const dayByCurrency = new Map<string, number>();
      for (const t of dayTrades) {
        addCurrency(dayByCurrency, t.currency, t.net);
        const o = classify(t.net, t.r, opts);
        if (o === "win") wins += 1;
        else if (o === "loss") losses += 1;
        else breakevens += 1;
        if (typeof t.r === "number") {
          rSum += t.r;
          rCount += 1;
        }
      }
      const r = rCount ? Math.round((rSum / rCount) * 100) / 100 : null;
      const inMonth = date >= monthStartKey && date <= monthEndKey;
      const open = openByDate.get(date) ?? 0;
      weekOpen += open;
      if (inMonth) monthOpen += open;
      days.push({ date, inMonth, trades: dayTrades.length, wins, losses, breakevens, r, byCurrency: toRows(dayByCurrency), hasJournal: journalDates.has(date), open });
      weekTrades += dayTrades.length;
      for (const [currency, net] of dayByCurrency) addCurrency(weekByCurrency, currency, net);
      if (inMonth) {
        monthTrades += dayTrades.length;
        monthWins += wins;
        monthLosses += losses;
        monthBreakevens += breakevens;
        if (rCount) {
          monthR += rSum;
          monthRCount += rCount;
        }
        for (const [currency, net] of dayByCurrency) addCurrency(monthByCurrency, currency, net);
      }
      if (rCount) {
        weekR += rSum;
        weekRCount += rCount;
      }
    }
    weeks.push({ days, total: { trades: weekTrades, r: weekRCount ? Math.round((weekR / weekRCount) * 100) / 100 : null, byCurrency: toRows(weekByCurrency), open: weekOpen } });
  }

  return {
    year,
    month,
    from: gridStart,
    to: gridEnd,
    weeks,
    monthTotal: {
      open: monthOpen,
      trades: monthTrades,
      wins: monthWins,
      losses: monthLosses,
      breakevens: monthBreakevens,
      r: monthRCount ? Math.round((monthR / monthRCount) * 100) / 100 : null,
      byCurrency: toRows(monthByCurrency),
    },
  };
}

export async function loadCombinedCalendarMonth(year: number, month: number, filter: CalendarFilter = {}): Promise<CombinedCalendarMonth> {
  const monthStartKey = `${year}-${pad2(month)}-01`;
  const monthEndKey = calcMonthEnd(monthStartKey);
  const gridStart = weekStart(monthStartKey);
  const gridEnd = addDays(weekStart(monthEndKey), 6);

  const [facts, journalRows] = await Promise.all([
    loadTradeFacts({
      from: gridStart,
      to: gridEnd,
      includeAll: true,
      accountIds: filter.accountId ? [filter.accountId] : undefined,
      firmId: filter.firmId,
      phaseId: filter.phaseId,
    }),
    db()
      .select({ journalDate: schema.tjDailyJournals.journalDate })
      .from(schema.tjDailyJournals)
      .where(and(gte(schema.tjDailyJournals.journalDate, gridStart), lte(schema.tjDailyJournals.journalDate, gridEnd))),
  ]);

  const eligible = facts.filter((t): t is JournalTradeFact & { net: number } => isEligible(t));
  const journalDates = new Set(journalRows.map((r) => r.journalDate));
  const settings = await loadJournalSettings();
  return buildCombinedCalendarGrid(year, month, eligible, journalDates, { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount }, openByDate(facts));
}

export type CombinedDayDetail = {
  date: string;
  trades: JournalTradeFact[];
  journals: { assetClass: AssetClass; id: string; publication: string }[];
};

export async function loadCombinedDayDetail(date: string, filter: CalendarFilter = {}): Promise<CombinedDayDetail> {
  const [trades, journalRows] = await Promise.all([
    loadTradeFacts({
      from: date,
      to: date,
      includeAll: true,
      accountIds: filter.accountId ? [filter.accountId] : undefined,
      firmId: filter.firmId,
      phaseId: filter.phaseId,
    }),
    db()
      .select({ id: schema.tjDailyJournals.id, publication: schema.tjDailyJournals.publication, assetClass: schema.tjDailyJournals.assetClass })
      .from(schema.tjDailyJournals)
      .where(eq(schema.tjDailyJournals.journalDate, date)),
  ]);
  return { date, trades, journals: journalRows.map((r) => ({ assetClass: r.assetClass as AssetClass, id: r.id, publication: r.publication })) };
}

export async function loadDayDetail(assetClass: AssetClass, date: string, filter: CalendarFilter = {}): Promise<DayDetail> {
  const [trades, [journal]] = await Promise.all([
    loadTradeFacts({
      assetClass,
      from: date,
      to: date,
      includeAll: true,
      accountIds: filter.accountId ? [filter.accountId] : undefined,
      firmId: filter.firmId,
      phaseId: filter.phaseId,
    }),
    db()
      .select({ id: schema.tjDailyJournals.id, publication: schema.tjDailyJournals.publication })
      .from(schema.tjDailyJournals)
      .where(and(eq(schema.tjDailyJournals.assetClass, assetClass), eq(schema.tjDailyJournals.journalDate, date)))
      .limit(1),
  ]);
  return { date, trades, journal: journal ?? null };
}
