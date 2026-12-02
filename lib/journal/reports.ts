/**
 * Weekly (Saturday) and monthly review figures, computed from trade facts —
 * never typed in. Pure and client-safe; callers pass the facts for the
 * period (published-only facts on public pages).
 *
 * Money figures are per currency and never mixed. Rankings (best setup,
 * instrument, week …) use the currency with the most trades in the period
 * ("main currency"), or R where every trade in the comparison has one.
 */

import { round } from "./calc/common";
import { convertTotals, type FxRate } from "./calc/fx";
import { addDays, DEFAULT_SESSIONS, forexSession, monthEnd, monthStart, type SessionWindow, weekdayOf, weekStart, zonedParts } from "./calc/time";
import {
  byCurrency,
  DEFAULT_METRIC_OPTIONS,
  groupBy,
  isEligible,
  outcome,
  type MetricOptions,
  summarize,
  type Summary,
  type TradeFact,
} from "./calc/metrics";
import { FOREX_SESSIONS, type ForexSession, type ReviewKind, type ReviewScope, SESSION_LABELS } from "./constants";

export type ReportTrade = TradeFact & { slug?: string; tradeDate: string; setups?: string[] };

export type TradeRef = { id: string; slug?: string; instrument: string; net: number; currency: string; r: number | null; tradeDate: string; assetClass?: "forex" | "crypto" };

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

function ref(t: ReportTrade & { net: number; assetClass?: "forex" | "crypto" }): TradeRef {
  const out: TradeRef = { id: t.id, slug: t.slug, instrument: t.instrument, net: t.net, currency: t.currency, r: t.r, tradeDate: t.tradeDate };
  if (t.assetClass) out.assetClass = t.assetClass;
  return out;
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

/* ==========================================================================
   Review reports (weekly / monthly reviews, /reviews).

   Everything below is pure, deterministic and serializable (no Date objects
   in the output). Rules (docs/REVIEWS.md):

   - Periods are Monday–Sunday weeks and calendar months, keyed by trade date
     (`tradeDate`, stored per trade, computed from the open time in the
     journal's time zone unless entered by hand). "Today" is the date in the
     same time zone (`todayKey`).
   - A period is *ended* only once its last day is before today. Until then
     it is *provisional*: figures run to today ("week to date"), and a review
     of it cannot be completed.
   - Only closed trades with a net P&L count; nothing after today (or after
     `now`, when given) and nothing after the period end is ever included.
   - Money is per currency and never mixed. A combined-scope total is shown
     only when every currency has a manual rate (method stated).
   ========================================================================== */

export type ReviewTrade = ReportTrade & {
  assetClass?: "forex" | "crypto";
  executionRating?: number | null;
  disciplineRating?: number | null;
};

export type ReviewPeriod = { kind: ReviewKind; start: string; end: string };
export type PeriodStatus = "future" | "provisional" | "ended";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The date in `timeZone` at `now` — the same rule that gives a trade its trade date. */
export function todayKey(now: Date, timeZone = "UTC"): string {
  return zonedParts(now, timeZone).dateKey;
}

export function isDateKey(value: string): boolean {
  return DATE_KEY.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** The week (Mon–Sun) or month containing `dateKey`. */
export function reviewPeriod(kind: ReviewKind, dateKey: string): ReviewPeriod {
  const b = kind === "weekly" ? weekBounds(dateKey) : monthBounds(dateKey);
  return { kind, start: b.from, end: b.to };
}

/** A stored review's period start must be a Monday (weekly) or the 1st (monthly). */
export function isPeriodStart(kind: ReviewKind, dateKey: string): boolean {
  return isDateKey(dateKey) && reviewPeriod(kind, dateKey).start === dateKey;
}

/** The period `steps` periods before (negative) or after (positive) the one starting at `start`. */
export function shiftPeriod(kind: ReviewKind, start: string, steps: number): ReviewPeriod {
  if (kind === "weekly") return reviewPeriod(kind, addDays(weekStart(start), steps * 7));
  const [y, m] = start.split("-").map(Number);
  const index = y * 12 + (m - 1) + steps;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return reviewPeriod(kind, `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`);
}

function dayMonth(dateKey: string): { day: number; month: number; year: number } {
  const [year, month, day] = dateKey.split("-").map(Number);
  return { day, month, year };
}

/** "9 Nov" / "26 Oct – 1 Nov" style range, deterministic (no locale). */
export function rangeLabel(from: string, to: string, withYear = false): string {
  const a = dayMonth(from);
  const b = dayMonth(to);
  const year = withYear ? ` ${b.year}` : "";
  if (from === to) return `${a.day} ${MONTHS_SHORT[a.month - 1]}${year}`;
  if (a.month === b.month && a.year === b.year) return `${a.day}–${b.day} ${MONTHS_SHORT[b.month - 1]}${year}`;
  const aYear = withYear && a.year !== b.year ? ` ${a.year}` : "";
  return `${a.day} ${MONTHS_SHORT[a.month - 1]}${aYear} – ${b.day} ${MONTHS_SHORT[b.month - 1]}${year}`;
}

/** "Week of 9–15 Nov 2026" or "November 2026". */
export function periodLabel(kind: ReviewKind, start: string, end: string): string {
  if (kind === "monthly") {
    const { month, year } = dayMonth(start);
    return `${MONTHS_LONG[month - 1]} ${year}`;
  }
  return `Week of ${rangeLabel(start, end, true)}`;
}

export type PeriodState = {
  status: PeriodStatus;
  /** Last day the figures cover: the period end, or today while it is running. Null for a future period. */
  asOf: string | null;
  /** Completion is allowed only once the period has ended (its last day is before today). */
  canComplete: boolean;
};

export function periodState(period: { start: string; end: string }, today: string): PeriodState {
  if (period.start > today) return { status: "future", asOf: null, canComplete: false };
  if (period.end >= today) return { status: "provisional", asOf: today, canComplete: false };
  return { status: "ended", asOf: period.end, canComplete: true };
}

/**
 * The period "New review" opens by default. Weekly: the current week on
 * Saturday and Sunday (the Saturday review — provisional until the week
 * ends), otherwise the most recent ended week. Monthly: the current month
 * once its last seven days have begun, otherwise the most recent ended month.
 */
export function defaultReviewPeriod(kind: ReviewKind, today: string): ReviewPeriod {
  const current = reviewPeriod(kind, today);
  if (kind === "weekly") return weekdayOf(today) >= 5 ? current : shiftPeriod(kind, current.start, -1);
  return addDays(current.end, -6) <= today ? current : shiftPeriod(kind, current.start, -1);
}

export type CurrencyAmount = { currency: string; amount: number };

/** One row of a breakdown table (setup, session, instrument, direction …). R is currency-free; money stays per currency. */
export type BreakdownRow = {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number | null;
  totalR: number | null;
  averageR: number | null;
  rTrades: number;
  net: CurrencyAmount[];
};

/** How rankings were scored: by R when every trade in the comparison has one, otherwise by net P&L in one currency. */
export type RankBasis = { by: "r" | "net"; currency: string | null };

export type RankedRow = { key: string; label: string; trades: number; score: number; totalR: number | null; net: CurrencyAmount[] };

export type ReviewWeekRow = {
  index: number;
  /** "Week 1 · 1 Nov" — the clipped range inside the month. */
  label: string;
  /** The full Monday–Sunday week. */
  weekStart: string;
  weekEnd: string;
  /** Clipped to the month. */
  from: string;
  to: string;
  clipped: boolean;
  status: PeriodStatus;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  r: number | null;
  net: CurrencyAmount[];
};

export type ReviewReport = {
  kind: ReviewKind;
  scope: ReviewScope;
  period: { start: string; end: string; label: string };
  status: PeriodStatus;
  asOf: string | null;
  today: string;
  basis: RankBasis;
  breakeven: { r: number; amount: number };
  overall: {
    trades: number;
    wins: number;
    losses: number;
    breakevens: number;
    /** wins ÷ (wins + losses), percent. */
    winRate: number | null;
    totalR: number | null;
    averageR: number | null;
    rTrades: number;
    tradingDays: number;
    /** Per currency, never mixed. */
    pnl: { currency: string; trades: number; net: number; grossProfit: number; grossLoss: number; commission: number; financing: number }[];
    /** Net ÷ eligible trades, per currency. */
    expectancy: { currency: string; value: number | null; trades: number }[];
    /** Null (shown "—") when the currency has no losing P&L. */
    profitFactor: { currency: string; value: number | null }[];
    /** Closed-trade drawdown: largest fall of cumulative closed-trade net, per currency. */
    closedTradeDrawdown: CurrencyAmount[];
    /** Combined scope only, and only when every currency has a manual rate. */
    converted: { currency: string; total: number; method: string; parts: { currency: string; amount: number; rate: number; asOf: string | null; converted: number }[] } | null;
    /** Combined scope: currencies with no manual rate to the reporting currency (then totals are listed separately). */
    conversionMissing: string[];
  };
  performance: {
    tradeBasis: RankBasis;
    bestTrade: TradeRef | null;
    worstTrade: TradeRef | null;
    /** Setups and strategies ranked by total R (or net in one currency), among those with at least `setupMinSample` trades. */
    setupMinSample: number;
    bestSetup: RankedRow | null;
    worstSetup: RankedRow | null;
    bestInstrument: RankedRow | null;
    long: BreakdownRow | null;
    short: BreakdownRow | null;
    averageWinR: number | null;
    averageLossR: number | null;
  };
  execution: {
    ruleCompliance: { rate: number | null; followed: number; recorded: number };
    plan: { yes: number; partial: number; no: number; unrecorded: number; rate: number | null; partialRate: number | null };
    executionRating: { average: number | null; rated: number };
    disciplineRating: { average: number | null; rated: number };
    /** Trades carrying each mistake tag, most frequent first. */
    mistakes: { key: string; count: number }[];
    tradesWithMistakes: number;
    /** Mistakes in ≥ 2 trades this period, or in ≥ 2 consecutive weeks. */
    recurring: { key: string; count: number; reasons: ("repeated" | "consecutive_weeks")[]; weeks: string[] }[];
  };
  /** Forex sessions; null for Crypto. For the combined scope, Forex trades only (`forexOnly`). */
  sessions: { forexOnly: boolean; trades: number; rows: BreakdownRow[] } | null;
  setups: BreakdownRow[];
  instruments: BreakdownRow[];
  /** R and trade count per trading day (for the small chart). */
  days: { date: string; trades: number; r: number | null; net: CurrencyAmount[] }[];
  monthly: {
    weeks: ReviewWeekRow[];
    bestWeek: ReviewWeekRow | null;
    worstWeek: ReviewWeekRow | null;
    /** R per week in order (weeks that have started), with the running total. */
    trend: { label: string; r: number | null; cumulativeR: number }[];
    /** Trades carrying each mistake per week row. */
    mistakeFrequency: { key: string; total: number; perWeek: number[] }[];
  } | null;
};

export type ReviewReportOptions = MetricOptions & {
  /** Today's date key in the journal's time zone (see todayKey). */
  today: string;
  /** Exclude anything closed after this moment as well. */
  now?: Date;
  sessions?: Record<"asia" | "london" | "new_york", SessionWindow>;
  reportingCurrency?: string;
  fxRates?: FxRate[];
  /** Minimum trades for a setup to be ranked best/worst. Default: 1 weekly, 2 monthly. */
  setupMinSample?: number;
};

type Eligible = ReviewTrade & { net: number };

const r2 = (v: number) => round(v, 2);
const sumR = (list: { r: number | null }[]) => {
  const rs = list.flatMap((t) => (typeof t.r === "number" && Number.isFinite(t.r) ? [t.r] : []));
  return { total: rs.length ? r2(rs.reduce((s, x) => s + x, 0)) : null, average: rs.length ? r2(rs.reduce((s, x) => s + x, 0) / rs.length) : null, count: rs.length };
};

function netByCurrency(list: Eligible[]): CurrencyAmount[] {
  const map = new Map<string, number>();
  for (const t of list) map.set(t.currency, (map.get(t.currency) ?? 0) + t.net);
  return [...map].map(([currency, amount]) => ({ currency, amount: r2(amount) })).sort((a, b) => a.currency.localeCompare(b.currency));
}

function tally(list: Eligible[], opts: MetricOptions) {
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  for (const t of list) {
    const o = outcome(t, opts);
    if (o === "win") wins += 1;
    else if (o === "loss") losses += 1;
    else breakevens += 1;
  }
  return { wins, losses, breakevens, winRate: wins + losses ? r2((wins / (wins + losses)) * 100) : null };
}

function breakdownRow(key: string, label: string, list: Eligible[], opts: MetricOptions): BreakdownRow {
  const r = sumR(list);
  return { key, label, trades: list.length, ...tally(list, opts), totalR: r.total, averageR: r.average, rTrades: r.count, net: netByCurrency(list) };
}

function breakdown(list: Eligible[], keysOf: (t: Eligible) => string[], opts: MetricOptions, labelOf: (key: string) => string = (k) => k, order?: readonly string[]): BreakdownRow[] {
  const groups = new Map<string, Eligible[]>();
  for (const key of order ?? []) groups.set(key, []);
  for (const t of list) {
    for (const key of new Set(keysOf(t).filter(Boolean))) {
      const g = groups.get(key) ?? [];
      g.push(t);
      groups.set(key, g);
    }
  }
  const rows = [...groups].map(([key, g]) => breakdownRow(key, labelOf(key), g, opts));
  if (order) return rows;
  return rows.sort((a, b) => b.trades - a.trades || (b.totalR ?? 0) - (a.totalR ?? 0) || a.key.localeCompare(b.key));
}

function scoreRow(row: BreakdownRow, basis: RankBasis): number {
  if (basis.by === "r") return row.totalR ?? 0;
  return row.net.find((n) => n.currency === basis.currency)?.amount ?? 0;
}

function rankRows(rows: BreakdownRow[], basis: RankBasis, minSample: number): { best: RankedRow | null; worst: RankedRow | null } {
  const scored = rows
    .filter((r) => r.trades >= Math.max(1, minSample))
    .map((r) => ({ key: r.key, label: r.label, trades: r.trades, score: scoreRow(r, basis), totalR: r.totalR, net: r.net }));
  if (!scored.length) return { best: null, worst: null };
  const best = scored.slice().sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))[0];
  const worst = scored.length > 1 ? scored.slice().sort((a, b) => a.score - b.score || a.key.localeCompare(b.key))[0] : null;
  return { best, worst };
}

function rankBasis(list: Eligible[]): RankBasis {
  if (list.length && list.every((t) => typeof t.r === "number" && Number.isFinite(t.r))) return { by: "r", currency: null };
  const counts = new Map<string, number>();
  for (const t of list) counts.set(t.currency, (counts.get(t.currency) ?? 0) + 1);
  const main = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  return { by: "net", currency: main };
}

const inBasis = (list: Eligible[], basis: RankBasis) => (basis.by === "r" ? list : list.filter((t) => t.currency === basis.currency));

function mistakesOf(t: ReviewTrade): string[] {
  return [...new Set(t.mistakes ?? [])];
}

function inScope(t: ReviewTrade, scope: ReviewScope): boolean {
  if (scope === "combined" || !t.assetClass) return true;
  return t.assetClass === scope;
}

function sessionOf(t: ReviewTrade, windows?: Record<"asia" | "london" | "new_york", SessionWindow>): ForexSession {
  if (t.session && (FOREX_SESSIONS as readonly string[]).includes(t.session)) return t.session as ForexSession;
  return forexSession(t.openedAt, windows ?? DEFAULT_SESSIONS);
}

/** Eligible trades of `scope` dated within [from, to], never after today or `now`. */
function select(all: ReviewTrade[], scope: ReviewScope, from: string, to: string, opts: ReviewReportOptions): Eligible[] {
  const last = to < opts.today ? to : opts.today;
  const nowMs = opts.now?.getTime();
  return all.filter(
    (t): t is Eligible =>
      isEligible(t) && inScope(t, scope) && t.tradeDate >= from && t.tradeDate <= last && (nowMs === undefined || (t.closedAt ?? t.openedAt).getTime() <= nowMs),
  );
}

/**
 * The computed half of a review: every figure from trades, nothing typed in.
 * `all` may contain trades outside the period (they are filtered here); for
 * weekly reviews, pass the previous week's trades too so recurring mistakes
 * across consecutive weeks are found.
 */
export function reviewReport(all: ReviewTrade[], kind: ReviewKind, scope: ReviewScope, periodStart: string, opts: ReviewReportOptions): ReviewReport {
  const period = reviewPeriod(kind, periodStart);
  const state = periodState(period, opts.today);
  const metric: MetricOptions = { breakevenR: opts.breakevenR, breakevenAmount: opts.breakevenAmount };
  const be = { ...DEFAULT_METRIC_OPTIONS, ...Object.fromEntries(Object.entries(metric).filter(([, v]) => v !== undefined)) };
  const list = state.asOf ? select(all, scope, period.start, period.end, opts) : [];
  const basis = rankBasis(list);

  // Overall, per currency.
  const currencies = [...byCurrency(list)].map(([currency, g]) => ({ currency, summary: summarize(g, metric) })).sort((a, b) => a.currency.localeCompare(b.currency));
  const r = sumR(list);
  const counts = tally(list, metric);
  let converted: ReviewReport["overall"]["converted"] = null;
  let conversionMissing: string[] = [];
  if (scope === "combined" && opts.reportingCurrency && currencies.length) {
    const target = opts.reportingCurrency.toUpperCase();
    const needed = currencies.length > 1 || currencies[0].currency.toUpperCase() !== target;
    if (needed) {
      const c = convertTotals(currencies.map((x) => ({ currency: x.currency, amount: x.summary.net })), target, opts.fxRates ?? [], state.asOf ?? undefined);
      conversionMissing = c.missing;
      if (!c.missing.length && c.total !== null) {
        converted = {
          currency: c.currency,
          total: c.total,
          method: c.method,
          parts: c.parts.map((p) => ({ currency: p.currency, amount: p.amount, rate: p.rate as number, asOf: p.asOf, converted: p.converted as number })),
        };
      }
    }
  }

  // Trade performance.
  const ranked = inBasis(list, basis)
    .slice()
    .sort((a, b) => (basis.by === "r" ? (b.r as number) - (a.r as number) : b.net - a.net) || a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id));
  const setups = breakdown(list, (t) => [...(t.setups ?? []), ...(t.strategies ?? [])], metric);
  const setupsForRank = basis.by === "r" ? setups : breakdown(inBasis(list, basis), (t) => [...(t.setups ?? []), ...(t.strategies ?? [])], metric);
  const instruments = breakdown(list, (t) => [t.instrument], metric);
  const instrumentsForRank = basis.by === "r" ? instruments : breakdown(inBasis(list, basis), (t) => [t.instrument], metric);
  const setupMinSample = Math.max(1, opts.setupMinSample ?? (kind === "monthly" ? 2 : 1));
  const setupRank = rankRows(setupsForRank, basis, setupMinSample);
  const longs = list.filter((t) => t.direction === "long");
  const shorts = list.filter((t) => t.direction === "short");
  const winRs = list.filter((t) => outcome(t, metric) === "win");
  const lossRs = list.filter((t) => outcome(t, metric) === "loss");

  // Execution.
  const ruled = list.filter((t) => typeof t.followedRules === "boolean");
  const followed = ruled.filter((t) => t.followedRules).length;
  const plan = { yes: 0, partial: 0, no: 0, unrecorded: 0 };
  for (const t of list) {
    if (t.planFollowed === "yes" || t.planFollowed === "partial" || t.planFollowed === "no") plan[t.planFollowed] += 1;
    else plan.unrecorded += 1;
  }
  const planRecorded = plan.yes + plan.partial + plan.no;
  const ratingOf = (key: "executionRating" | "disciplineRating") => {
    const xs = list.flatMap((t) => (typeof t[key] === "number" && Number.isFinite(t[key]) ? [t[key] as number] : []));
    return { average: xs.length ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : null, rated: xs.length };
  };
  const mistakeCounts = new Map<string, number>();
  for (const t of list) for (const m of mistakesOf(t)) mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
  const mistakes = [...mistakeCounts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  // Week rows (monthly) and the weeks used to find consecutive-week mistakes.
  const weekSpans: { from: string; to: string; weekStart: string }[] = [];
  let monthly: ReviewReport["monthly"] = null;
  if (kind === "monthly") {
    const weeks: ReviewWeekRow[] = [];
    let index = 1;
    for (let ws = weekStart(period.start); ws <= period.end; ws = addDays(ws, 7), index += 1) {
      const we = addDays(ws, 6);
      const from = ws < period.start ? period.start : ws;
      const to = we > period.end ? period.end : we;
      const wState = periodState({ start: from, end: to }, opts.today);
      const wl = list.filter((t) => t.tradeDate >= from && t.tradeDate <= to);
      const wr = sumR(wl);
      weeks.push({
        index,
        label: `Week ${index} · ${rangeLabel(from, to)}`,
        weekStart: ws,
        weekEnd: we,
        from,
        to,
        clipped: from !== ws || to !== we,
        status: wState.status,
        trades: wl.length,
        ...(({ wins, losses, breakevens }) => ({ wins, losses, breakevens }))(tally(wl, metric)),
        r: wr.total,
        net: netByCurrency(wl),
      });
      weekSpans.push({ from, to, weekStart: ws });
    }
    const weekScore = (w: ReviewWeekRow) => (basis.by === "r" ? (w.r ?? 0) : (w.net.find((n) => n.currency === basis.currency)?.amount ?? 0));
    const active = weeks.filter((w) => w.trades > 0 && (basis.by === "r" || w.net.some((n) => n.currency === basis.currency)));
    const bestWeek = active.length ? active.slice().sort((a, b) => weekScore(b) - weekScore(a) || a.index - b.index)[0] : null;
    const worstWeek = active.length > 1 ? active.slice().sort((a, b) => weekScore(a) - weekScore(b) || a.index - b.index)[0] : null;
    // Cumulative R from the trades' own R (summed unrounded), not from the rounded week totals.
    let cumulative = 0;
    const trend = weeks
      .filter((w) => w.status !== "future")
      .map((w) => {
        for (const t of list) if (t.tradeDate >= w.from && t.tradeDate <= w.to && typeof t.r === "number" && Number.isFinite(t.r)) cumulative += t.r;
        return { label: w.label, r: w.r, cumulativeR: r2(cumulative) };
      });
    const mistakeFrequency = mistakes.map(({ key, count }) => ({
      key,
      total: count,
      perWeek: weeks.map((w) => list.filter((t) => t.tradeDate >= w.from && t.tradeDate <= w.to && mistakesOf(t).includes(key)).length),
    }));
    monthly = { weeks, bestWeek, worstWeek, trend, mistakeFrequency };
  } else {
    const prev = shiftPeriod("weekly", period.start, -1);
    weekSpans.push({ from: prev.start, to: prev.end, weekStart: prev.start }, { from: period.start, to: period.end, weekStart: period.start });
  }

  // Recurring mistakes: ≥ 2 trades this period, or present in ≥ 2 consecutive weeks.
  const weekTrades = weekSpans.map((w) => ({ ...w, trades: select(all, scope, w.from, w.to, opts) }));
  const recurring = mistakes.flatMap(({ key, count }) => {
    const reasons: ("repeated" | "consecutive_weeks")[] = [];
    if (count >= 2) reasons.push("repeated");
    const present = weekTrades.map((w) => w.trades.some((t) => mistakesOf(t).includes(key)));
    const weeks = new Set<string>();
    for (let i = 1; i < present.length; i += 1) {
      if (present[i] && present[i - 1]) {
        weeks.add(weekTrades[i - 1].weekStart);
        weeks.add(weekTrades[i].weekStart);
      }
    }
    if (weeks.size) reasons.push("consecutive_weeks");
    return reasons.length ? [{ key, count, reasons, weeks: [...weeks].sort() }] : [];
  });

  // Sessions (Forex only).
  let sessions: ReviewReport["sessions"] = null;
  if (scope !== "crypto") {
    const fx = scope === "combined" ? list.filter((t) => t.assetClass === "forex") : list;
    sessions = {
      forexOnly: scope === "combined",
      trades: fx.length,
      rows: breakdown(fx, (t) => [sessionOf(t, opts.sessions)], metric, (k) => SESSION_LABELS[k as ForexSession] ?? k, FOREX_SESSIONS),
    };
  }

  const dayRows = breakdown(list, (t) => [t.tradeDate], metric).sort((a, b) => a.key.localeCompare(b.key));

  return {
    kind,
    scope,
    period: { start: period.start, end: period.end, label: periodLabel(kind, period.start, period.end) },
    status: state.status,
    asOf: state.asOf,
    today: opts.today,
    basis,
    breakeven: { r: be.breakevenR, amount: be.breakevenAmount },
    overall: {
      trades: list.length,
      wins: counts.wins,
      losses: counts.losses,
      breakevens: counts.breakevens,
      winRate: counts.winRate,
      totalR: r.total,
      averageR: r.average,
      rTrades: r.count,
      tradingDays: new Set(list.map((t) => t.tradeDate)).size,
      pnl: currencies.map(({ currency, summary: s }) => ({
        currency,
        trades: s.trades,
        net: s.net,
        grossProfit: s.grossProfit,
        grossLoss: s.grossLoss,
        commission: s.commission,
        financing: s.financing,
      })),
      expectancy: currencies.map(({ currency, summary: s }) => ({ currency, value: s.expectancy, trades: s.trades })),
      profitFactor: currencies.map(({ currency, summary: s }) => ({ currency, value: s.profitFactor })),
      closedTradeDrawdown: currencies.map(({ currency, summary: s }) => ({ currency, amount: s.maxDrawdown })),
      converted,
      conversionMissing,
    },
    performance: {
      tradeBasis: basis,
      bestTrade: ranked.length ? ref(ranked[0]) : null,
      worstTrade: ranked.length > 1 ? ref(ranked[ranked.length - 1]) : null,
      setupMinSample,
      bestSetup: setupRank.best,
      worstSetup: setupRank.worst,
      bestInstrument: rankRows(instrumentsForRank, basis, 1).best,
      long: longs.length ? breakdownRow("long", "Long", longs, metric) : null,
      short: shorts.length ? breakdownRow("short", "Short", shorts, metric) : null,
      averageWinR: sumR(winRs).average,
      averageLossR: sumR(lossRs).average,
    },
    execution: {
      ruleCompliance: { rate: ruled.length ? r2((followed / ruled.length) * 100) : null, followed, recorded: ruled.length },
      plan: {
        ...plan,
        rate: planRecorded ? r2((plan.yes / planRecorded) * 100) : null,
        partialRate: planRecorded ? r2((plan.partial / planRecorded) * 100) : null,
      },
      executionRating: ratingOf("executionRating"),
      disciplineRating: ratingOf("disciplineRating"),
      mistakes,
      tradesWithMistakes: list.filter((t) => mistakesOf(t).length > 0).length,
      recurring,
    },
    sessions,
    setups,
    instruments,
    days: dayRows.map((d) => ({ date: d.key, trades: d.trades, r: d.totalR, net: d.net })),
    monthly,
  };
}
