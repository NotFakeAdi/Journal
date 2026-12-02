import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass, Direction, TransactionKind } from "../constants";
import { byCurrency, groupBy, holdBucket, isEligible, outcome, rDistribution, sortByClose, summarize, type GroupRow, type MetricOptions, type Summary, type TradeFact } from "../calc/metrics";
import { WEEKDAY_LABELS, addDays, monthStart, weekStart, zonedParts } from "../calc/time";
import { economics, type Economics } from "../calc/economics";
import { completeTotal, convertTotals } from "../calc/fx";
import { loadJournalSettings } from "./common";
import { loadTradeFacts, type FactFilter, type JournalTradeFact } from "./facts";
import { usedLabels } from "./trade-options";

/**
 * Analytics reads: everything on the analytics, journal-overview and
 * division-dashboard pages is derived from `loadTradeFacts`, grouped by
 * currency so money is never mixed across currencies. R-based and
 * categorical breakdowns (weekday, rule adherence, risk) are currency-free
 * and computed once over every eligible trade.
 */

export type AnalyticsFilter = {
  from?: string;
  to?: string;
  accountId?: string;
  firmId?: string;
  phaseId?: string;
  direction?: Direction;
  strategyId?: string;
  setupId?: string;
  session?: string;
  timeframe?: string;
  /** Trades whose entry-model list contains this entry model. */
  entryModel?: string;
  /** Trades whose confluence list contains this confluence. */
  confluence?: string;
  /** Crypto only. */
  instrumentId?: string;
  /** Ignore from/to and take the N most-recently-closed eligible trades instead (e.g. "last 100 trades"). */
  lastN?: number;
};

/** An asset class, or every division combined (money is still never mixed across currencies). */
export type AnalyticsScope = AssetClass | "all";

function toFactFilter(assetClass: AnalyticsScope, f: AnalyticsFilter): FactFilter {
  return {
    assetClass: assetClass === "all" ? undefined : assetClass,
    from: f.lastN ? undefined : f.from,
    to: f.lastN ? undefined : f.to,
    accountIds: f.accountId ? [f.accountId] : undefined,
    firmId: f.firmId,
    phaseId: f.phaseId,
    direction: f.direction,
    strategyId: f.strategyId,
    setupId: f.setupId,
    session: f.session,
    timeframe: f.timeframe,
    entryModel: f.entryModel,
    confluence: f.confluence,
    instrumentId: f.instrumentId,
  };
}

export const PERIOD_PRESETS = ["30", "90", "180", "365", "all", "custom"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** Resolves a period preset to a from/to date range (inclusive) in the journal's own time zone. "all" and "custom" return no bounds here — "custom" expects the caller's own from/to. */
export async function resolvePeriodPreset(preset: string, customFrom?: string, customTo?: string): Promise<{ from?: string; to?: string }> {
  if (preset === "custom") return { from: customFrom, to: customTo };
  const days = Number(preset);
  if (!Number.isFinite(days) || days <= 0) return {};
  const settings = await loadJournalSettings();
  const to = zonedParts(new Date(), settings.timeZone).dateKey;
  const from = addDays(to, -(days - 1));
  return { from, to };
}

/** How many eligible (closed, net P&L) trades match a filter, ignoring its date range — for enabling "last 100 trades". */
export async function countEligibleTrades(assetClass: AnalyticsScope, filter: Omit<AnalyticsFilter, "lastN" | "from" | "to"> = {}): Promise<number> {
  const facts = await loadTradeFacts(toFactFilter(assetClass, filter));
  return facts.filter(isEligible).length;
}

function perCurrency<T>(facts: TradeFact[], fn: (list: TradeFact[]) => T): { currency: string; result: T }[] {
  return [...byCurrency(facts)].map(([currency, list]) => ({ currency, result: fn(list) }));
}

export type CurrencyBlock = {
  currency: string;
  summary: Summary;
  equityCurve: { at: string; tradeId: string; net: number; cumulative: number }[];
  /** Per day: net, counts (shared outcome() with the saved breakeven settings) and the day's average R. */
  daily: { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null }[];
  /** Per Monday-start week / per month: net and the total R of the period's trades (from the trades, never from daily averages). */
  weekly: { period: string; net: number; trades: number; r: number | null }[];
  monthly: { period: string; net: number; trades: number; r: number | null }[];
  rDistribution: { key: string; count: number }[];
  pnlDistribution: { key: string; count: number }[];
  long: Summary | null;
  short: Summary | null;
  byWeekday: GroupRow[];
  byHour: GroupRow[];
  bySetup: GroupRow[];
  byStrategy: GroupRow[];
  byTimeframe: GroupRow[];
  /** Multi-membership: a trade with two entry models counts once in each row, so rows don't add up to the total. */
  byEntryModel: GroupRow[];
  /** Multi-membership, like byEntryModel. */
  byConfluence: GroupRow[];
  byEmotion: GroupRow[];
  byMistake: GroupRow[];
  byAccount: GroupRow[];
  byPhase: GroupRow[];
  bySession: GroupRow[] | null;
  pips: { total: number; average: number | null } | null;
  byInstrument: GroupRow[] | null;
  byHoldBucket: GroupRow[] | null;
  /** Only populated for the combined ("all") scope, split back out by division. */
  byAssetClass: GroupRow[] | null;
  fees: number | null;
  funding: number | null;
};

export type AnalyticsReport = {
  assetClass: AnalyticsScope;
  from: string | null;
  to: string | null;
  /** True when this report used the N most-recently-closed trades instead of a date range. */
  lastN: number | null;
  tradesConsidered: number;
  currencies: CurrencyBlock[];
  planFollowed: { yes: number; no: number; partial: number; unknown: number };
  riskConsistency: {
    avgRiskPct: number | null;
    minRiskPct: number | null;
    maxRiskPct: number | null;
    avgPlannedRR: number | null;
    avgRealizedR: number | null;
    points: { plannedRr: number; r: number }[];
  };
  ruleAdherence: number | null;
  ruleTrades: number;
  ruleFollowed: number;
  /** Execution/discipline self-ratings (1–5, as entered), averaged over eligible trades that recorded one. */
  ratings: {
    avgExecution: number | null;
    executionTrades: number;
    avgDiscipline: number | null;
    disciplineTrades: number;
  };
  /** How often each mistake tag appears on an eligible trade, most frequent first. Currency-free. */
  mistakeFrequency: { key: string; count: number }[];
  /** Cumulative R in closing order — currency-free, so comparable across Forex and Crypto. */
  rEquityCurve: { at: string; tradeId: string; r: number; cumulative: number }[];
};

/**
 * Period totals straight from the trades: net and total R are summed unrounded
 * and rounded once. (Summing per-day average R would be wrong: Monday +2 and −1,
 * Tuesday +1 is 2R, not 0.5 + 1 = 1.5R.)
 */
export function rollupTrades(trades: { date: string; net: number; r: number | null }[], keyFn: (dateKey: string) => string): { period: string; net: number; trades: number; r: number | null }[] {
  const by = new Map<string, { net: number; trades: number; r: number; rCount: number }>();
  for (const t of trades) {
    const key = keyFn(t.date);
    const acc = by.get(key) ?? { net: 0, trades: 0, r: 0, rCount: 0 };
    acc.net += t.net;
    acc.trades += 1;
    if (typeof t.r === "number" && Number.isFinite(t.r)) {
      acc.r += t.r;
      acc.rCount += 1;
    }
    by.set(key, acc);
  }
  return [...by.entries()]
    .map(([period, v]) => ({ period, net: Math.round(v.net * 100) / 100, trades: v.trades, r: v.rCount ? Math.round(v.r * 100) / 100 : null }))
    .sort((a, b) => a.period.localeCompare(b.period));
}

function pnlBuckets(facts: TradeFact[]): { key: string; count: number }[] {
  const nets = facts.filter(isEligible).map((t) => t.net);
  if (!nets.length) return [];
  const min = Math.min(...nets, 0);
  const max = Math.max(...nets, 0);
  const span = max - min || 1;
  const bucketCount = 8;
  const size = span / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, i) => {
    const lo = min + i * size;
    const hi = i === bucketCount - 1 ? max : min + (i + 1) * size;
    return { key: `${lo.toFixed(0)} to ${hi.toFixed(0)}`, lo, hi, count: 0 };
  });
  for (const n of nets) {
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((n - min) / size)));
    buckets[idx].count += 1;
  }
  return buckets.map((b) => ({ key: b.key, count: b.count }));
}

/**
 * Keys for a multi-label grouping (entry models, confluences): each distinct
 * label on a trade once, exactly as saved — the same match the entry-model and
 * confluence filters use (jsonb containment), so a row and its filter agree.
 */
function labelKeys(list: readonly string[] | undefined): string[] {
  return [...new Set((list ?? []).map((w) => w.trim()).filter(Boolean))];
}

function currencyBlock(assetClass: AnalyticsScope, currency: string, list: JournalTradeFact[], timeZone: string, opts: MetricOptions = {}): CurrencyBlock {
  const summary = summarize(list, opts);
  let cumulative = 0;
  const sorted = [...list]
    .filter((t): t is JournalTradeFact & { net: number } => isEligible(t))
    .sort((a, b) => (a.closedAt ?? a.openedAt).getTime() - (b.closedAt ?? b.openedAt).getTime());
  const equityCurve = sorted.map((t) => {
    cumulative += t.net;
    return { at: (t.closedAt ?? t.openedAt).toISOString(), tradeId: t.id, net: Math.round(t.net * 100) / 100, cumulative: Math.round(cumulative * 100) / 100 };
  });
  const dayOf = (t: TradeFact) => zonedParts(t.closedAt ?? t.openedAt, timeZone).dateKey;
  const dailyRows: CurrencyBlock["daily"] = [];
  {
    const byDay = new Map<string, { net: number; trades: number; wins: number; losses: number; breakevens: number; rs: number[] }>();
    for (const t of list) {
      if (!isEligible(t)) continue;
      const date = dayOf(t);
      const row = byDay.get(date) ?? { net: 0, trades: 0, wins: 0, losses: 0, breakevens: 0, rs: [] };
      row.net += t.net;
      row.trades += 1;
      const o = outcome(t, opts);
      if (o === "win") row.wins += 1;
      else if (o === "loss") row.losses += 1;
      else row.breakevens += 1;
      if (typeof t.r === "number") row.rs.push(t.r);
      byDay.set(date, row);
    }
    for (const [date, row] of byDay) {
      dailyRows.push({
        date,
        net: Math.round(row.net * 100) / 100,
        trades: row.trades,
        wins: row.wins,
        losses: row.losses,
        breakevens: row.breakevens,
        r: row.rs.length ? Math.round((row.rs.reduce((s, x) => s + x, 0) / row.rs.length) * 100) / 100 : null,
      });
    }
    dailyRows.sort((a, b) => a.date.localeCompare(b.date));
  }

  const tradeRows = sorted.map((t) => ({ date: dayOf(t), net: t.net, r: t.r }));
  const weekly = rollupTrades(tradeRows, weekStart);
  const monthly = rollupTrades(tradeRows, monthStart);

  const byWeekday = groupBy(list, (t) => WEEKDAY_LABELS[zonedParts(t.openedAt, timeZone).weekday], opts);
  const byHour = groupBy(list, (t) => String(zonedParts(t.openedAt, timeZone).hour).padStart(2, "0") + ":00", opts);
  const bySetup = groupBy(list, (t) => (t as JournalTradeFact).setups ?? [], opts);
  const byStrategy = groupBy(list, (t) => t.strategies ?? [], opts);
  const byTimeframe = groupBy(list, (t) => t.timeframe || null, opts);
  const byEntryModel = groupBy(list, (t) => labelKeys((t as JournalTradeFact).entryModels), opts);
  const byConfluence = groupBy(list, (t) => labelKeys((t as JournalTradeFact).confluences), opts);
  const byEmotion = groupBy(list, (t) => t.emotion || null, opts);
  const byMistake = groupBy(list, (t) => t.mistakes ?? [], opts);
  const byAccount = groupBy(list, (t) => (t as JournalTradeFact).accountNickname || t.accountId, opts);
  const byPhase = groupBy(list, (t) => (t as JournalTradeFact).phaseName ?? null, opts);

  const bySession = assetClass === "forex" ? groupBy(list, (t) => t.session ?? null, opts) : null;
  const pips =
    assetClass === "forex"
      ? (() => {
          const withPips = list.filter((t) => isEligible(t) && typeof t.pips === "number");
          if (!withPips.length) return { total: 0, average: null };
          const total = Math.round(withPips.reduce((s, t) => s + (t.pips as number), 0) * 10) / 10;
          return { total, average: Math.round((total / withPips.length) * 10) / 10 };
        })()
      : null;
  const byInstrument = assetClass === "crypto" ? groupBy(list, (t) => t.instrument, opts) : null;
  const byHoldBucket = assetClass === "crypto" ? groupBy(list, (t) => holdBucket(t), opts) : null;
  const byAssetClass = assetClass === "all" ? groupBy(list, (t) => (t as JournalTradeFact).assetClass, opts) : null;
  const fees = assetClass === "crypto" ? summary.commission : null;
  const funding = assetClass === "crypto" ? summary.financing : null;

  return {
    currency,
    summary,
    equityCurve,
    daily: dailyRows,
    weekly,
    monthly,
    rDistribution: rDistribution(list),
    pnlDistribution: pnlBuckets(list),
    long: list.some((t) => t.direction === "long") ? summarize(list.filter((t) => t.direction === "long"), opts) : null,
    short: list.some((t) => t.direction === "short") ? summarize(list.filter((t) => t.direction === "short"), opts) : null,
    byWeekday,
    byHour,
    bySetup,
    byStrategy,
    byTimeframe,
    byEntryModel,
    byConfluence,
    byEmotion,
    byMistake,
    byAccount,
    byPhase,
    bySession,
    pips,
    byInstrument,
    byHoldBucket,
    byAssetClass,
    fees,
    funding,
  };
}

/** The saved breakeven settings, so analytics, the calendar and reviews call wins/losses/breakevens alike. */
const metricOptionsOf = (settings: { breakevenR: number; breakevenAmount: number }): MetricOptions => ({ breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount });

export async function loadAnalytics(assetClass: AnalyticsScope, filter: AnalyticsFilter = {}): Promise<AnalyticsReport> {
  const settings = await loadJournalSettings();
  const opts = metricOptionsOf(settings);
  const loaded = await loadTradeFacts(toFactFilter(assetClass, filter));
  const facts = filter.lastN ? sortByClose(loaded.filter(isEligible)).slice(-filter.lastN) : loaded;
  const eligible = facts.filter(isEligible);

  const ratingOf = (key: "executionRating" | "disciplineRating") => {
    const vals = eligible.flatMap((t) => {
      const v = (t as JournalTradeFact)[key];
      return typeof v === "number" ? [v] : [];
    });
    return { avg: vals.length ? Math.round((vals.reduce((s, x) => s + x, 0) / vals.length) * 100) / 100 : null, trades: vals.length };
  };
  const execution = ratingOf("executionRating");
  const discipline = ratingOf("disciplineRating");

  const mistakeCounts = new Map<string, number>();
  for (const t of eligible) {
    for (const m of (t as JournalTradeFact).mistakes ?? []) mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
  }
  const mistakeFrequency = [...mistakeCounts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);

  let rCumulative = 0;
  const rEquityCurve = sortByClose(eligible.filter((t) => typeof t.r === "number")).map((t) => {
    rCumulative += t.r as number;
    return { at: (t.closedAt ?? t.openedAt).toISOString(), tradeId: t.id, r: Math.round((t.r as number) * 100) / 100, cumulative: Math.round(rCumulative * 100) / 100 };
  });

  const planFollowed = { yes: 0, no: 0, partial: 0, unknown: 0 };
  for (const t of eligible) {
    if (t.planFollowed === "yes") planFollowed.yes += 1;
    else if (t.planFollowed === "no") planFollowed.no += 1;
    else if (t.planFollowed === "partial") planFollowed.partial += 1;
    else planFollowed.unknown += 1;
  }

  const riskPcts = eligible.flatMap((t) => (typeof t.riskPct === "number" ? [t.riskPct] : []));
  const withBoth = eligible.flatMap((t) => (typeof t.plannedRr === "number" && typeof t.r === "number" ? [{ plannedRr: t.plannedRr, r: t.r }] : []));
  const plannedRRs = eligible.flatMap((t) => (typeof t.plannedRr === "number" ? [t.plannedRr] : []));
  const realizedRs = eligible.flatMap((t) => (typeof t.r === "number" ? [t.r] : []));
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 1000) / 1000 : null);

  const ruleTrades = eligible.filter((t) => typeof t.followedRules === "boolean");
  const ruleFollowed = ruleTrades.filter((t) => t.followedRules);

  return {
    assetClass,
    from: filter.lastN ? null : filter.from ?? null,
    to: filter.lastN ? null : filter.to ?? null,
    lastN: filter.lastN ?? null,
    tradesConsidered: eligible.length,
    currencies: perCurrency(facts, (list) => currencyBlock(assetClass, list[0]?.currency ?? "", list as JournalTradeFact[], settings.timeZone, opts)).map((x) => x.result),
    planFollowed,
    riskConsistency: {
      avgRiskPct: avg(riskPcts),
      minRiskPct: riskPcts.length ? Math.round(Math.min(...riskPcts) * 1000) / 1000 : null,
      maxRiskPct: riskPcts.length ? Math.round(Math.max(...riskPcts) * 1000) / 1000 : null,
      avgPlannedRR: avg(plannedRRs),
      avgRealizedR: avg(realizedRs),
      points: withBoth,
    },
    ruleAdherence: ruleTrades.length ? Math.round((ruleFollowed.length / ruleTrades.length) * 1000) / 10 : null,
    ruleTrades: ruleTrades.length,
    ruleFollowed: ruleFollowed.length,
    ratings: { avgExecution: execution.avg, executionTrades: execution.trades, avgDiscipline: discipline.avg, disciplineTrades: discipline.trades },
    mistakeFrequency,
    rEquityCurve,
  };
}

/* ------------------------------ Dashboards ------------------------------- */

export type DivisionDashboard = {
  assetClass: AssetClass;
  summary: { currency: string; value: Summary }[];
  equityCurve: { currency: string; points: { at: string; tradeId: string; net: number; cumulative: number }[] }[];
  thisMonthByDay: { currency: string; days: { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null }[] }[];
  /** Today, at a glance: R and net P&L per currency, trade count, win rate. */
  today: { currency: string; summary: Summary }[];
  todayR: { total: number | null; trades: number };
  /** This trading week (Mon–Sun) so far. */
  thisWeek: { currency: string; summary: Summary }[];
  thisWeekR: { total: number | null; trades: number };
  recentTrades: JournalTradeFact[];
  activeAccounts: { id: string; nickname: string; firmName: string | null; status: string; currency: string; currentPhase: string | null }[];
};

export async function loadDivisionDashboard(assetClass: AssetClass): Promise<DivisionDashboard> {
  const settings = await loadJournalSettings();
  const opts = metricOptionsOf(settings);
  const facts = await loadTradeFacts({ assetClass });
  const todayKey = zonedParts(new Date(), settings.timeZone).dateKey;
  const monthStartKey = monthStart(todayKey);
  const weekStartKey = weekStart(todayKey);

  const blocks = perCurrency(facts, (list) => currencyBlock(assetClass, list[0]?.currency ?? "", list as JournalTradeFact[], settings.timeZone, opts));

  const todayFacts = facts.filter((t) => isEligible(t) && t.tradeDate === todayKey);
  const weekFacts = facts.filter((t) => isEligible(t) && t.tradeDate >= weekStartKey && t.tradeDate <= todayKey);
  const rOf = (list: JournalTradeFact[]) => {
    const rs = list.flatMap((t) => (typeof t.r === "number" ? [t.r] : []));
    return { total: rs.length ? Math.round(rs.reduce((s, x) => s + x, 0) * 100) / 100 : null, trades: list.length };
  };

  const recentTrades = [...facts].filter((t) => t.status !== "cancelled").slice(-10).reverse();

  const accountRows = await db()
    .select({
      id: schema.tjAccounts.id,
      nickname: schema.tjAccounts.nickname,
      status: schema.tjAccounts.status,
      currency: schema.tjAccounts.currency,
      firmName: schema.tjPropFirms.name,
    })
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(and(eq(schema.tjAccounts.assetClass, assetClass), inArray(schema.tjAccounts.status, ["active", "funded", "purchased"])))
    .orderBy(desc(schema.tjAccounts.createdAt));

  const accountIds = accountRows.map((a) => a.id);
  const phaseRows = accountIds.length
    ? await db()
        .select({ accountId: schema.tjAccountPhases.accountId, name: schema.tjAccountPhases.name, position: schema.tjAccountPhases.position, status: schema.tjAccountPhases.status })
        .from(schema.tjAccountPhases)
        .where(inArray(schema.tjAccountPhases.accountId, accountIds))
    : [];
  const currentPhaseByAccount = new Map<string, string>();
  for (const p of phaseRows) {
    const prev = currentPhaseByAccount.get(p.accountId);
    if (!prev || p.status === "active") currentPhaseByAccount.set(p.accountId, p.name);
    else if (!currentPhaseByAccount.has(p.accountId)) currentPhaseByAccount.set(p.accountId, p.name);
  }

  return {
    assetClass,
    summary: blocks.map((b) => ({ currency: b.currency, value: b.result.summary })),
    equityCurve: blocks.map((b) => ({ currency: b.currency, points: b.result.equityCurve })),
    thisMonthByDay: blocks.map((b) => ({ currency: b.currency, days: b.result.daily.filter((d) => d.date >= monthStartKey) })),
    today: perCurrency(todayFacts, (l) => summarize(l, opts)).map((x) => ({ currency: x.currency, summary: x.result })),
    todayR: rOf(todayFacts),
    thisWeek: perCurrency(weekFacts, (l) => summarize(l, opts)).map((x) => ({ currency: x.currency, summary: x.result })),
    thisWeekR: rOf(weekFacts),
    recentTrades,
    activeAccounts: accountRows.map((a) => ({
      id: a.id,
      nickname: a.nickname,
      firmName: a.firmName,
      status: a.status,
      currency: a.currency,
      currentPhase: currentPhaseByAccount.get(a.id) ?? null,
    })),
  };
}

/* -------------------------------- Overview -------------------------------- */

export type JournalOverview = {
  forex: { summary: { currency: string; value: Summary }[]; trades: number };
  crypto: { summary: { currency: string; value: Summary }[]; trades: number };
  combined: {
    totalR: number | null;
    averageR: number | null;
    rTrades: number;
    netByCurrency: { currency: string; amount: number }[];
    /** `total` is null unless every currency could be converted (a partial sum is never shown as a total); `missing` lists the rest. */
    converted: { currency: string; total: number | null; missing: string[]; method: string } | null;
  };
  accountCounts: { status: string; count: number }[];
  recentTrades: JournalTradeFact[];
  economics: Economics[];
  isEmpty: boolean;
};

export async function loadJournalOverview(): Promise<JournalOverview> {
  const settings = await loadJournalSettings();
  const [forexFacts, cryptoFacts, accounts, txns, rateRows] = await Promise.all([
    loadTradeFacts({ assetClass: "forex" }),
    loadTradeFacts({ assetClass: "crypto" }),
    db().select({ status: schema.tjAccounts.status }).from(schema.tjAccounts),
    db()
      .select({ kind: schema.tjTransactions.kind, amount: schema.tjTransactions.amount, currency: schema.tjTransactions.currency })
      .from(schema.tjTransactions),
    db().select().from(schema.tjFxRates),
  ]);

  const allFacts = [...forexFacts, ...cryptoFacts].filter(isEligible);
  const withR = allFacts.filter((t) => typeof t.r === "number");
  const netByCurrency = [...byCurrency(allFacts)].map(([currency, list]) => ({ currency, amount: Math.round(list.reduce((s, t) => s + (isEligible(t) ? t.net : 0), 0) * 100) / 100 }));

  const rates = rateRows.map((r) => ({ from: r.fromCurrency, to: r.toCurrency, rate: r.rate, asOf: r.asOf }));
  const converted = netByCurrency.length ? convertTotals(netByCurrency, settings.reportingCurrency, rates) : null;

  const statusCounts = new Map<string, number>();
  for (const a of accounts) statusCounts.set(a.status, (statusCounts.get(a.status) ?? 0) + 1);

  const recentTrades = [...forexFacts, ...cryptoFacts]
    .filter((t) => t.status !== "cancelled")
    .sort((a, b) => (a.closedAt ?? a.openedAt).getTime() - (b.closedAt ?? b.openedAt).getTime())
    .slice(-10)
    .reverse();

  return {
    forex: { summary: [...byCurrency(forexFacts)].map(([currency, list]) => ({ currency, value: summarize(list, metricOptionsOf(settings)) })), trades: forexFacts.filter(isEligible).length },
    crypto: { summary: [...byCurrency(cryptoFacts)].map(([currency, list]) => ({ currency, value: summarize(list, metricOptionsOf(settings)) })), trades: cryptoFacts.filter(isEligible).length },
    combined: {
      totalR: withR.length ? Math.round(withR.reduce((s, t) => s + (t.r as number), 0) * 100) / 100 : null,
      averageR: withR.length ? Math.round((withR.reduce((s, t) => s + (t.r as number), 0) / withR.length) * 100) / 100 : null,
      rTrades: withR.length,
      netByCurrency,
      converted: converted ? { currency: converted.currency, total: completeTotal(converted), missing: converted.missing, method: converted.method } : null,
    },
    accountCounts: [...statusCounts.entries()].map(([status, count]) => ({ status, count })),
    recentTrades,
    economics: economics(txns.map((t) => ({ ...t, kind: t.kind as TransactionKind }))),
    isEmpty: accounts.length === 0 && allFacts.length === 0,
  };
}

/* ------------------------------- Comparison -------------------------------- */

/** Display names for a trade-comparison page, resolved in bulk so the compare page never joins tables itself. */
export async function loadCompareNames(ids: { instrumentIds: string[]; accountIds: string[]; strategyIds: string[]; tagIds: string[]; phaseIds: string[] }) {
  const [instruments, accounts, strategies, tags, phases] = await Promise.all([
    ids.instrumentIds.length
      ? db()
          .select({
            id: schema.tjInstruments.id,
            symbol: schema.tjInstruments.symbol,
            baseAsset: schema.tjInstruments.baseAsset,
            quoteCurrency: schema.tjInstruments.quoteCurrency,
            quantityUnit: schema.tjInstruments.quantityUnit,
            pricePrecision: schema.tjInstruments.pricePrecision,
          })
          .from(schema.tjInstruments)
          .where(inArray(schema.tjInstruments.id, ids.instrumentIds))
      : [],
    ids.accountIds.length
      ? db()
          .select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, firmName: schema.tjPropFirms.name })
          .from(schema.tjAccounts)
          .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
          .where(inArray(schema.tjAccounts.id, ids.accountIds))
      : [],
    ids.strategyIds.length ? db().select({ id: schema.tjStrategies.id, name: schema.tjStrategies.name, kind: schema.tjStrategies.kind }).from(schema.tjStrategies).where(inArray(schema.tjStrategies.id, ids.strategyIds)) : [],
    ids.tagIds.length ? db().select({ id: schema.tjTags.id, name: schema.tjTags.name }).from(schema.tjTags).where(inArray(schema.tjTags.id, ids.tagIds)) : [],
    ids.phaseIds.length ? db().select({ id: schema.tjAccountPhases.id, name: schema.tjAccountPhases.name }).from(schema.tjAccountPhases).where(inArray(schema.tjAccountPhases.id, ids.phaseIds)) : [],
  ]);
  return {
    instruments: new Map(instruments.map((i) => [i.id, i.symbol])),
    /** Unit and currencies per instrument, for the position line ("0.01 BTC (≈ 592.35 USDT at …)"). */
    instrumentSpecs: new Map(instruments.map((i) => [i.id, { baseAsset: i.baseAsset, quoteCurrency: i.quoteCurrency, quantityUnit: i.quantityUnit, pricePrecision: i.pricePrecision }])),
    accounts: new Map(accounts.map((a) => [a.id, { nickname: a.nickname, firmName: a.firmName }])),
    strategies: new Map(strategies.map((s) => [s.id, { name: s.name, kind: s.kind }])),
    tags: new Map(tags.map((t) => [t.id, t.name])),
    phases: new Map(phases.map((p) => [p.id, p.name])),
  };
}

/** Recent closed trades across both divisions, for the compare page's searchable pickers. */
export async function loadRecentTradesForCompare(limit = 300): Promise<{ id: string; label: string; assetClass: AssetClass; tradeDate: string }[]> {
  const facts = await loadTradeFacts({ includeAll: true });
  return [...facts]
    .sort((a, b) => (b.closedAt ?? b.openedAt).getTime() - (a.closedAt ?? a.openedAt).getTime())
    .slice(0, limit)
    .map((t) => ({
      id: t.id,
      assetClass: t.assetClass,
      tradeDate: t.tradeDate,
      label: `${t.tradeDate} · ${t.instrument} · ${t.direction === "long" ? "Long" : "Short"} · ${t.accountNickname}${t.net === null ? "" : ` · ${t.net >= 0 ? "+" : ""}${t.net} ${t.currency}`}`,
    }));
}

/* ---------------------------- Filter dropdowns ---------------------------- */

export type FilterOptions = {
  accounts: { id: string; nickname: string; currency: string }[];
  firms: { id: string; name: string }[];
  phases: { id: string; name: string; accountId: string }[];
  strategies: { id: string; name: string; kind: string }[];
  instruments: { id: string; symbol: string }[];
  /** Distinct entry models / confluences saved on trades of this scope. */
  entryModels: string[];
  confluences: string[];
};

/** Dropdown data for an analytics/calendar filter bar. Read-only; these tables belong to other engineers. */
export async function loadFilterOptions(assetClass: AnalyticsScope): Promise<FilterOptions> {
  const scope = assetClass === "all" ? undefined : assetClass;
  const [accounts, firms, strategies, instruments, entryModels, confluences] = await Promise.all([
    assetClass === "all"
      ? db().select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, currency: schema.tjAccounts.currency }).from(schema.tjAccounts)
      : db().select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, currency: schema.tjAccounts.currency }).from(schema.tjAccounts).where(eq(schema.tjAccounts.assetClass, assetClass)),
    db().select({ id: schema.tjPropFirms.id, name: schema.tjPropFirms.name }).from(schema.tjPropFirms),
    db().select({ id: schema.tjStrategies.id, name: schema.tjStrategies.name, kind: schema.tjStrategies.kind }).from(schema.tjStrategies),
    assetClass === "all"
      ? db().select({ id: schema.tjInstruments.id, symbol: schema.tjInstruments.symbol }).from(schema.tjInstruments)
      : db().select({ id: schema.tjInstruments.id, symbol: schema.tjInstruments.symbol }).from(schema.tjInstruments).where(eq(schema.tjInstruments.assetClass, assetClass)),
    usedLabels("entryModels", scope),
    usedLabels("confluences", scope),
  ]);
  const accountIds = accounts.map((a) => a.id);
  const phases = accountIds.length
    ? await db().select({ id: schema.tjAccountPhases.id, name: schema.tjAccountPhases.name, accountId: schema.tjAccountPhases.accountId }).from(schema.tjAccountPhases).where(inArray(schema.tjAccountPhases.accountId, accountIds))
    : [];
  return { accounts, firms, phases, strategies, instruments, entryModels, confluences };
}
