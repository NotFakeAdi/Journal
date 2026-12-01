/**
 * Weekly (Saturday) and monthly review figures, computed from trade facts —
 * never typed in. Pure and client-safe; callers pass the facts for the
 * period (published-only facts on public pages).
 *
 * Money figures are per currency and never mixed. Rankings (best setup,
 * instrument, week …) use the currency with the most trades in the period
 * ("main currency"), or R where every trade in the comparison has one.
 */

import { addDays, monthEnd, monthStart, weekStart } from "./calc/time";
import { byCurrency, groupBy, isEligible, outcome, type MetricOptions, summarize, type Summary, type TradeFact } from "./calc/metrics";

export type ReportTrade = TradeFact & { slug?: string; tradeDate: string; setups?: string[] };

export type TradeRef = { id: string; slug?: string; instrument: string; net: number; currency: string; r: number | null; tradeDate: string };

export type Ranked = { key: string; net: number; r: number | null; trades: number } | null;

export type PeriodReport = {
  from: string;
  to: string;
  mainCurrency: string | null;
  /** One summary per currency present in the period. */
  byCurrency: { currency: string; summary: Summary }[];
  /** R across every trade with an initial risk, any currency (R is currency-free). */
  rTrades: number;
  netR: number | null;
  averageR: number | null;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number | null;
  tradingDays: number;
  bestTrade: TradeRef | null;
  worstTrade: TradeRef | null;
  bestSetup: Ranked;
  worstSetup: Ranked;
  bestInstrument: Ranked;
  mostCommonMistake: { key: string; count: number } | null;
  ruleCompliance: number | null;
  /** Closed-trade drawdown in the main currency. */
  maxDrawdown: number | null;
  long: Summary | null;
  short: Summary | null;
  sessions: { key: string; summary: Summary }[];
  accounts: { key: string; summary: Summary }[];
};

const round2 = (v: number) => Math.round(v * 100) / 100;

function ref(t: ReportTrade & { net: number }): TradeRef {
  return { id: t.id, slug: t.slug, instrument: t.instrument, net: t.net, currency: t.currency, r: t.r, tradeDate: t.tradeDate };
}

function rank(rows: { key: string; summary: Summary }[], pick: "best" | "worst", useR: boolean): Ranked {
  const scored = rows
    .filter((r) => r.summary.trades > 0)
    .map((r) => ({ key: r.key, net: r.summary.net, r: r.summary.totalR, trades: r.summary.trades, score: useR ? (r.summary.totalR ?? 0) : r.summary.net }));
  if (!scored.length) return null;
  scored.sort((a, b) => (pick === "best" ? b.score - a.score : a.score - b.score));
  const { score: _score, ...top } = scored[0];
  return top;
}

export function periodReport(all: ReportTrade[], from: string, to: string, opts: MetricOptions = {}): PeriodReport {
  const trades = all.filter((t) => t.tradeDate >= from && t.tradeDate <= to);
  const eligible = trades.filter((t): t is ReportTrade & { net: number } => isEligible(t));
  const currencies = [...byCurrency(eligible)].map(([currency, list]) => ({ currency, summary: summarize(list, opts), count: list.length }));
  currencies.sort((a, b) => b.count - a.count);
  const mainCurrency = currencies[0]?.currency ?? null;
  const main = eligible.filter((t) => t.currency === mainCurrency);
  const withR = eligible.filter((t) => typeof t.r === "number");
  const everyHasR = eligible.length > 0 && withR.length === eligible.length;

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  for (const t of eligible) {
    const o = outcome(t, opts);
    if (o === "win") wins += 1;
    else if (o === "loss") losses += 1;
    else breakevens += 1;
  }

  const scoreOf = (t: ReportTrade & { net: number }) => (everyHasR ? (t.r as number) : t.net);
  const ranked = (everyHasR ? eligible : main).slice().sort((a, b) => scoreOf(b) - scoreOf(a));

  const setupRows = groupBy(everyHasR ? eligible : main, (t) => [...((t as ReportTrade).setups ?? []), ...(t.strategies ?? [])], opts);
  const instrumentRows = groupBy(everyHasR ? eligible : main, (t) => t.instrument, opts);
  const mistakeCounts = new Map<string, number>();
  for (const t of trades) for (const m of t.mistakes ?? []) mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
  const topMistake = [...mistakeCounts].sort((a, b) => b[1] - a[1])[0];
  const ruled = eligible.filter((t) => typeof t.followedRules === "boolean");

  return {
    from,
    to,
    mainCurrency,
    byCurrency: currencies.map(({ currency, summary }) => ({ currency, summary })),
    rTrades: withR.length,
    netR: withR.length ? round2(withR.reduce((s, t) => s + (t.r as number), 0)) : null,
    averageR: withR.length ? round2(withR.reduce((s, t) => s + (t.r as number), 0) / withR.length) : null,
    trades: eligible.length,
    wins,
    losses,
    breakevens,
    winRate: wins + losses ? round2((wins / (wins + losses)) * 100) : null,
    tradingDays: new Set(eligible.map((t) => t.tradeDate)).size,
    bestTrade: ranked.length ? ref(ranked[0]) : null,
    worstTrade: ranked.length ? ref(ranked[ranked.length - 1]) : null,
    bestSetup: rank(setupRows, "best", everyHasR),
    worstSetup: setupRows.length > 1 ? rank(setupRows, "worst", everyHasR) : null,
    bestInstrument: rank(instrumentRows, "best", everyHasR),
    mostCommonMistake: topMistake ? { key: topMistake[0], count: topMistake[1] } : null,
    ruleCompliance: ruled.length ? round2((ruled.filter((t) => t.followedRules).length / ruled.length) * 100) : null,
    maxDrawdown: mainCurrency ? summarize(main, opts).maxDrawdown : null,
    long: main.some((t) => t.direction === "long") ? summarize(main.filter((t) => t.direction === "long"), opts) : null,
    short: main.some((t) => t.direction === "short") ? summarize(main.filter((t) => t.direction === "short"), opts) : null,
    sessions: groupBy(main, (t) => t.session ?? null, opts),
    accounts: groupBy(main, (t) => t.accountId, opts),
  };
}

/** Monday–Sunday week containing `dateKey` (the Saturday review covers the week it falls in). */
export function weekBounds(dateKey: string): { from: string; to: string } {
  const from = weekStart(dateKey);
  return { from, to: addDays(from, 6) };
}

export function monthBounds(dateKey: string): { from: string; to: string } {
  return { from: monthStart(dateKey), to: monthEnd(dateKey) };
}

export function weeklyReport(trades: ReportTrade[], dateKey: string, opts: MetricOptions = {}): PeriodReport {
  const { from, to } = weekBounds(dateKey);
  return periodReport(trades, from, to, opts);
}

export type MonthlyReport = PeriodReport & { weeks: { from: string; to: string; net: number | null; r: number | null; trades: number }[]; bestWeek: string | null; worstWeek: string | null };

export function monthlyReport(trades: ReportTrade[], dateKey: string, opts: MetricOptions = {}): MonthlyReport {
  const { from, to } = monthBounds(dateKey);
  const report = periodReport(trades, from, to, opts);
  const weeks: MonthlyReport["weeks"] = [];
  for (let start = weekStart(from); start <= to; start = addDays(start, 7)) {
    const w = periodReport(trades, start < from ? from : start, addDays(start, 6) > to ? to : addDays(start, 6), opts);
    const main = w.byCurrency.find((c) => c.currency === report.mainCurrency)?.summary ?? null;
    weeks.push({ from: w.from, to: w.to, net: main ? main.net : null, r: w.netR, trades: w.trades });
  }
  const active = weeks.filter((w) => w.trades > 0);
  const score = (w: (typeof weeks)[number]) => (report.rTrades === report.trades && report.trades > 0 ? (w.r ?? 0) : (w.net ?? 0));
  const sorted = active.slice().sort((a, b) => score(b) - score(a));
  return { ...report, weeks, bestWeek: sorted[0]?.from ?? null, worstWeek: sorted.length > 1 ? sorted[sorted.length - 1].from : null };
}
