/**
 * Performance statistics over closed trades. Definitions (also in docs/TRADING-JOURNAL.md):
 *
 *  Eligible trade   a closed trade with a net P&L. Open and cancelled trades are ignored.
 *  Breakeven        |R| ≤ breakevenR when the trade has an R, otherwise |net| ≤ breakevenAmount.
 *  Win rate         wins ÷ (wins + losses). Breakevens are excluded from the denominator and
 *                   reported on their own (breakeven rate = breakevens ÷ eligible trades).
 *  Profit factor    gross profit ÷ |gross loss|; null when there are no losses (shown as "—").
 *  Expectancy       net P&L ÷ eligible trades (currency); average R over trades with an R.
 *  Max drawdown     largest peak-to-trough fall of cumulative closed-trade net P&L, in time
 *                   order. It is a closed-trade drawdown, not an intraday equity drawdown.
 *  Streaks          consecutive wins/losses in closing order; breakevens end neither.
 *
 * Every function expects trades in a single currency; mixed currencies must be split
 * (see byCurrency) or converted first (see fx.ts). Nothing is ever filtered out to
 * improve the numbers.
 */

import { round } from "./common";

export type TradeFact = {
  id: string;
  accountId: string;
  phaseId: string | null;
  instrument: string;
  direction: "long" | "short";
  status: string;
  openedAt: Date;
  closedAt: Date | null;
  currency: string;
  net: number | null;
  gross: number | null;
  commission: number;
  financing: number;
  initialRisk: number | null;
  riskPct: number | null;
  r: number | null;
  plannedRr: number | null;
  pips?: number | null;
  session?: string | null;
  timeframe?: string;
  planFollowed?: string | null;
  followedRules?: boolean | null;
  emotion?: string;
  strategies?: string[];
  mistakes?: string[];
};

export type Outcome = "win" | "loss" | "breakeven";
export type MetricOptions = { breakevenR?: number; breakevenAmount?: number };

export const DEFAULT_METRIC_OPTIONS: Required<MetricOptions> = { breakevenR: 0.05, breakevenAmount: 0 };

/**
 * Options over the defaults, ignoring keys that are present but undefined: `{ ...defaults, ...{ breakevenR: undefined } }`
 * would otherwise erase the default and count breakevens as wins.
 */
export function metricOptions(opts: MetricOptions = {}): Required<MetricOptions> {
  return {
    breakevenR: typeof opts.breakevenR === "number" && Number.isFinite(opts.breakevenR) ? opts.breakevenR : DEFAULT_METRIC_OPTIONS.breakevenR,
    breakevenAmount: typeof opts.breakevenAmount === "number" && Number.isFinite(opts.breakevenAmount) ? opts.breakevenAmount : DEFAULT_METRIC_OPTIONS.breakevenAmount,
  };
}

export function isEligible(t: TradeFact): t is TradeFact & { net: number } {
  return t.status === "closed" && typeof t.net === "number" && Number.isFinite(t.net);
}

/** Win/loss/breakeven for one closed trade. Only its R and net are read. Every view (calendar, reviews, analytics) uses this with the saved settings. */
export function outcome(t: Pick<TradeFact, "r"> & { net: number }, opts: MetricOptions = {}): Outcome {
  const { breakevenR, breakevenAmount } = metricOptions(opts);
  if (typeof t.r === "number" && Number.isFinite(t.r)) {
    if (Math.abs(t.r) <= breakevenR) return "breakeven";
  } else if (Math.abs(t.net) <= breakevenAmount) {
    return "breakeven";
  }
  return t.net > 0 ? "win" : t.net < 0 ? "loss" : "breakeven";
}

export const closeTime = (t: TradeFact) => (t.closedAt ?? t.openedAt).getTime();

export function sortByClose<T extends TradeFact>(trades: T[]): T[] {
  return [...trades].sort((a, b) => closeTime(a) - closeTime(b) || a.id.localeCompare(b.id));
}

export type Summary = {
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number | null;
  lossRate: number | null;
  breakevenRate: number | null;
  net: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  expectancy: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  averageR: number | null;
  totalR: number | null;
  rTrades: number;
  averageRiskPct: number | null;
  maxWinStreak: number;
  maxLossStreak: number;
  /** The streak still open at the most recent (last-closed) eligible trade; breakevens don't end it. */
  currentStreak: { type: "win" | "loss" | "none"; count: number };
  maxDrawdown: number;
  commission: number;
  financing: number;
  averageHoldMs: number | null;
  ruleTrades: number;
  ruleFollowed: number;
  ruleAdherence: number | null;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

export function summarize(all: TradeFact[], opts: MetricOptions = {}): Summary {
  const trades = sortByClose(all.filter(isEligible));
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let net = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let winStreak = 0;
  let lossStreak = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  const winValues: number[] = [];
  const lossValues: number[] = [];
  const rs: number[] = [];
  const riskPcts: number[] = [];
  const holds: number[] = [];
  let commission = 0;
  let financing = 0;
  let ruleTrades = 0;
  let ruleFollowed = 0;

  for (const t of trades) {
    const o = outcome(t, opts);
    net += t.net;
    peak = Math.max(peak, net);
    maxDrawdown = Math.max(maxDrawdown, peak - net);
    commission += t.commission;
    financing += t.financing;
    if (typeof t.r === "number" && Number.isFinite(t.r)) rs.push(t.r);
    if (typeof t.riskPct === "number" && Number.isFinite(t.riskPct)) riskPcts.push(t.riskPct);
    if (t.closedAt) holds.push(t.closedAt.getTime() - t.openedAt.getTime());
    if (typeof t.followedRules === "boolean") {
      ruleTrades += 1;
      if (t.followedRules) ruleFollowed += 1;
    }
    if (t.net > 0) grossProfit += t.net;
    else if (t.net < 0) grossLoss += t.net;
    if (o === "win") {
      wins += 1;
      winValues.push(t.net);
      winStreak += 1;
      lossStreak = 0;
    } else if (o === "loss") {
      losses += 1;
      lossValues.push(t.net);
      lossStreak += 1;
      winStreak = 0;
    } else {
      breakevens += 1;
    }
    maxWinStreak = Math.max(maxWinStreak, winStreak);
    maxLossStreak = Math.max(maxLossStreak, lossStreak);
  }

  const n = trades.length;
  const decided = wins + losses;
  const r2 = (v: number | null) => (v === null ? null : round(v, 2));
  return {
    trades: n,
    wins,
    losses,
    breakevens,
    winRate: decided ? round((wins / decided) * 100, 2) : null,
    lossRate: decided ? round((losses / decided) * 100, 2) : null,
    breakevenRate: n ? round((breakevens / n) * 100, 2) : null,
    net: round(net, 2),
    grossProfit: round(grossProfit, 2),
    grossLoss: round(grossLoss, 2),
    profitFactor: grossLoss < 0 ? round(grossProfit / Math.abs(grossLoss), 2) : null,
    expectancy: n ? round(net / n, 2) : null,
    averageWin: r2(avg(winValues)),
    averageLoss: r2(avg(lossValues)),
    largestWin: winValues.length ? round(Math.max(...winValues), 2) : null,
    largestLoss: lossValues.length ? round(Math.min(...lossValues), 2) : null,
    averageR: rs.length ? round(avg(rs) as number, 2) : null,
    totalR: rs.length ? round(rs.reduce((s, x) => s + x, 0), 2) : null,
    rTrades: rs.length,
    averageRiskPct: riskPcts.length ? round(avg(riskPcts) as number, 2) : null,
    maxWinStreak,
    maxLossStreak,
    currentStreak: winStreak > 0 ? { type: "win", count: winStreak } : lossStreak > 0 ? { type: "loss", count: lossStreak } : { type: "none", count: 0 },
    maxDrawdown: round(maxDrawdown, 2),
    commission: round(commission, 2),
    financing: round(financing, 2),
    averageHoldMs: holds.length ? Math.round(avg(holds) as number) : null,
    ruleTrades,
    ruleFollowed,
    ruleAdherence: ruleTrades ? round((ruleFollowed / ruleTrades) * 100, 1) : null,
  };
}

export type GroupRow = { key: string; summary: Summary };

/** Summaries per key; a trade with several keys (e.g. two strategies) counts once in each. */
export function groupBy(trades: TradeFact[], key: (t: TradeFact) => string | string[] | null | undefined, opts: MetricOptions = {}): GroupRow[] {
  const groups = new Map<string, TradeFact[]>();
  for (const t of trades) {
    const k = key(t);
    const keys = Array.isArray(k) ? k : k === null || k === undefined || k === "" ? [] : [k];
    for (const g of keys) {
      const list = groups.get(g) ?? [];
      list.push(t);
      groups.set(g, list);
    }
  }
  return [...groups].map(([k, list]) => ({ key: k, summary: summarize(list, opts) })).sort((a, b) => b.summary.net - a.summary.net);
}

export function byCurrency(trades: TradeFact[]): Map<string, TradeFact[]> {
  const out = new Map<string, TradeFact[]>();
  for (const t of trades) {
    const list = out.get(t.currency) ?? [];
    list.push(t);
    out.set(t.currency, list);
  }
  return out;
}

export type CurvePoint = { at: string; tradeId: string; net: number; cumulative: number };

export function equityCurve(trades: TradeFact[]): CurvePoint[] {
  // The running total stays unrounded; each point is rounded on its own (no drift).
  let cumulative = 0;
  return sortByClose(trades.filter(isEligible)).map((t) => {
    cumulative += t.net;
    return { at: (t.closedAt ?? t.openedAt).toISOString(), tradeId: t.id, net: round(t.net, 2), cumulative: round(cumulative, 2) };
  });
}

export type DayRow = { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null };

/** One row per day that has eligible trades, keyed by `dayOf` (e.g. the trade date in the journal's time zone). */
export function daily(trades: TradeFact[], dayOf: (t: TradeFact) => string, opts: MetricOptions = {}): DayRow[] {
  const days = new Map<string, DayRow & { rs: number[] }>();
  for (const t of trades) {
    if (!isEligible(t)) continue;
    const date = dayOf(t);
    const row = days.get(date) ?? { date, net: 0, trades: 0, wins: 0, losses: 0, breakevens: 0, r: null, rs: [] };
    row.net += t.net;
    row.trades += 1;
    const o = outcome(t, opts);
    if (o === "win") row.wins += 1;
    else if (o === "loss") row.losses += 1;
    else row.breakevens += 1;
    if (typeof t.r === "number") row.rs.push(t.r);
    days.set(date, row);
  }
  return [...days.values()]
    .map(({ rs, ...row }) => ({ ...row, net: round(row.net, 2), r: rs.length ? round(rs.reduce((s, x) => s + x, 0), 2) : null }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Closed-trade drawdown of a balance series that starts at `startingBalance`, in money and percent of the peak. */
export function balanceDrawdown(trades: TradeFact[], startingBalance: number): { amount: number; pct: number | null; lowest: number; peak: number } {
  let balance = startingBalance;
  let peak = startingBalance;
  let lowest = startingBalance;
  let amount = 0;
  let pct: number | null = null;
  for (const t of sortByClose(trades.filter(isEligible))) {
    balance += t.net;
    peak = Math.max(peak, balance);
    lowest = Math.min(lowest, balance);
    if (peak - balance > amount) {
      amount = peak - balance;
      pct = peak > 0 ? (amount / peak) * 100 : null;
    }
  }
  return { amount: round(amount, 2), pct: pct === null ? null : round(pct, 2), lowest: round(lowest, 2), peak: round(peak, 2) };
}

export const R_BUCKETS = [
  { key: "≤ −2R", test: (r: number) => r <= -2 },
  { key: "−2R to −1R", test: (r: number) => r > -2 && r <= -1 },
  { key: "−1R to 0R", test: (r: number) => r > -1 && r < 0 },
  { key: "0R", test: (r: number) => r === 0 },
  { key: "0R to 1R", test: (r: number) => r > 0 && r < 1 },
  { key: "1R to 2R", test: (r: number) => r >= 1 && r < 2 },
  { key: "2R to 3R", test: (r: number) => r >= 2 && r < 3 },
  { key: "≥ 3R", test: (r: number) => r >= 3 },
] as const;

export function rDistribution(trades: TradeFact[]): { key: string; count: number }[] {
  const rs = trades.filter(isEligible).flatMap((t) => (typeof t.r === "number" ? [t.r] : []));
  return R_BUCKETS.map((b) => ({ key: b.key, count: rs.filter(b.test).length }));
}

/** Holding-time buckets for the crypto analytics. */
export const HOLD_BUCKETS = [
  { key: "Under 15 min", max: 15 * 60_000 },
  { key: "15 min – 1 h", max: 60 * 60_000 },
  { key: "1 – 4 h", max: 4 * 3_600_000 },
  { key: "4 – 24 h", max: 24 * 3_600_000 },
  { key: "1 – 7 days", max: 7 * 86_400_000 },
  { key: "Over 7 days", max: Infinity },
] as const;

export function holdBucket(t: TradeFact): string | null {
  if (!t.closedAt) return null;
  const ms = t.closedAt.getTime() - t.openedAt.getTime();
  return HOLD_BUCKETS.find((b) => ms < b.max)?.key ?? null;
}
