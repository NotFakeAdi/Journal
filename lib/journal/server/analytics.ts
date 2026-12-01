import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass, Direction, TransactionKind } from "../constants";
import { byCurrency, groupBy, holdBucket, isEligible, rDistribution, summarize, type GroupRow, type Summary, type TradeFact } from "../calc/metrics";
import { WEEKDAY_LABELS, monthStart, weekStart, zonedParts } from "../calc/time";
import { economics, type Economics } from "../calc/economics";
import { convertTotals } from "../calc/fx";
import { loadJournalSettings } from "./common";
import { loadTradeFacts, type FactFilter, type JournalTradeFact } from "./facts";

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
  /** Crypto only. */
  instrumentId?: string;
};

function toFactFilter(assetClass: AssetClass, f: AnalyticsFilter): FactFilter {
  return {
    assetClass,
    from: f.from,
    to: f.to,
    accountIds: f.accountId ? [f.accountId] : undefined,
    firmId: f.firmId,
    phaseId: f.phaseId,
    direction: f.direction,
    strategyId: f.strategyId,
    instrumentId: f.instrumentId,
  };
}

function perCurrency<T>(facts: TradeFact[], fn: (list: TradeFact[]) => T): { currency: string; result: T }[] {
  return [...byCurrency(facts)].map(([currency, list]) => ({ currency, result: fn(list) }));
}

export type CurrencyBlock = {
  currency: string;
  summary: Summary;
  equityCurve: { at: string; tradeId: string; net: number; cumulative: number }[];
  daily: { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null }[];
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
  byEmotion: GroupRow[];
  byMistake: GroupRow[];
  byAccount: GroupRow[];
  byPhase: GroupRow[];
  bySession: GroupRow[] | null;
  pips: { total: number; average: number | null } | null;
  byInstrument: GroupRow[] | null;
  byHoldBucket: GroupRow[] | null;
  fees: number | null;
  funding: number | null;
};

export type AnalyticsReport = {
  assetClass: AssetClass;
  from: string | null;
  to: string | null;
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
};

function rollup<T extends { date: string; net: number; trades: number; r: number | null }>(rows: T[], keyFn: (dateKey: string) => string): { period: string; net: number; trades: number; r: number | null }[] {
  const by = new Map<string, { net: number; trades: number; r: number; rCount: number }>();
  for (const row of rows) {
    const key = keyFn(row.date);
    const acc = by.get(key) ?? { net: 0, trades: 0, r: 0, rCount: 0 };
    acc.net += row.net;
    acc.trades += row.trades;
    if (row.r !== null) {
      acc.r += row.r;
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

function currencyBlock(assetClass: AssetClass, currency: string, list: JournalTradeFact[], timeZone: string): CurrencyBlock {
  const summary = summarize(list);
  let cumulative = 0;
  const sorted = [...list]
    .filter((t): t is JournalTradeFact & { net: number } => isEligible(t))
    .sort((a, b) => (a.closedAt ?? a.openedAt).getTime() - (b.closedAt ?? b.openedAt).getTime());
  const equityCurve = sorted.map((t) => {
    cumulative = Math.round((cumulative + t.net) * 100) / 100;
    return { at: (t.closedAt ?? t.openedAt).toISOString(), tradeId: t.id, net: Math.round(t.net * 100) / 100, cumulative };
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
      if (t.net > 0) row.wins += 1;
      else if (t.net < 0) row.losses += 1;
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

  const weekly = rollup(dailyRows, weekStart);
  const monthly = rollup(dailyRows, monthStart);

  const byWeekday = groupBy(list, (t) => WEEKDAY_LABELS[zonedParts(t.openedAt, timeZone).weekday]);
  const byHour = groupBy(list, (t) => String(zonedParts(t.openedAt, timeZone).hour).padStart(2, "0") + ":00");
  const bySetup = groupBy(list, (t) => (t as JournalTradeFact).setups ?? []);
  const byStrategy = groupBy(list, (t) => t.strategies ?? []);
  const byTimeframe = groupBy(list, (t) => t.timeframe || null);
  const byEmotion = groupBy(list, (t) => t.emotion || null);
  const byMistake = groupBy(list, (t) => t.mistakes ?? []);
  const byAccount = groupBy(list, (t) => (t as JournalTradeFact).accountNickname || t.accountId);
  const byPhase = groupBy(list, (t) => (t as JournalTradeFact).phaseName ?? null);

  const bySession = assetClass === "forex" ? groupBy(list, (t) => t.session ?? null) : null;
  const pips =
    assetClass === "forex"
      ? (() => {
          const withPips = list.filter((t) => isEligible(t) && typeof t.pips === "number");
          if (!withPips.length) return { total: 0, average: null };
          const total = Math.round(withPips.reduce((s, t) => s + (t.pips as number), 0) * 10) / 10;
          return { total, average: Math.round((total / withPips.length) * 10) / 10 };
        })()
      : null;
  const byInstrument = assetClass === "crypto" ? groupBy(list, (t) => t.instrument) : null;
  const byHoldBucket = assetClass === "crypto" ? groupBy(list, (t) => holdBucket(t)) : null;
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
    long: list.some((t) => t.direction === "long") ? summarize(list.filter((t) => t.direction === "long")) : null,
    short: list.some((t) => t.direction === "short") ? summarize(list.filter((t) => t.direction === "short")) : null,
    byWeekday,
    byHour,
    bySetup,
    byStrategy,
    byTimeframe,
    byEmotion,
    byMistake,
    byAccount,
    byPhase,
    bySession,
    pips,
    byInstrument,
    byHoldBucket,
    fees,
    funding,
  };
}

export async function loadAnalytics(assetClass: AssetClass, filter: AnalyticsFilter = {}): Promise<AnalyticsReport> {
  const settings = await loadJournalSettings();
  const facts = await loadTradeFacts(toFactFilter(assetClass, filter));
  const eligible = facts.filter(isEligible);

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
    from: filter.from ?? null,
    to: filter.to ?? null,
    tradesConsidered: eligible.length,
    currencies: perCurrency(facts, (list) => currencyBlock(assetClass, list[0]?.currency ?? "", list as JournalTradeFact[], settings.timeZone)).map((x) => x.result),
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
  };
}

/* ------------------------------ Dashboards ------------------------------- */

export type DivisionDashboard = {
  assetClass: AssetClass;
  summary: { currency: string; value: Summary }[];
  equityCurve: { currency: string; points: { at: string; tradeId: string; net: number; cumulative: number }[] }[];
  thisMonthByDay: { currency: string; days: { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null }[] }[];
  recentTrades: JournalTradeFact[];
  activeAccounts: { id: string; nickname: string; firmName: string | null; status: string; currency: string; currentPhase: string | null }[];
};

export async function loadDivisionDashboard(assetClass: AssetClass): Promise<DivisionDashboard> {
  const settings = await loadJournalSettings();
  const facts = await loadTradeFacts({ assetClass });
  const monthStartKey = monthStart(zonedParts(new Date(), settings.timeZone).dateKey);

  const blocks = perCurrency(facts, (list) => currencyBlock(assetClass, list[0]?.currency ?? "", list as JournalTradeFact[], settings.timeZone));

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
    forex: { summary: [...byCurrency(forexFacts)].map(([currency, list]) => ({ currency, value: summarize(list) })), trades: forexFacts.filter(isEligible).length },
    crypto: { summary: [...byCurrency(cryptoFacts)].map(([currency, list]) => ({ currency, value: summarize(list) })), trades: cryptoFacts.filter(isEligible).length },
    combined: {
      totalR: withR.length ? Math.round(withR.reduce((s, t) => s + (t.r as number), 0) * 100) / 100 : null,
      averageR: withR.length ? Math.round((withR.reduce((s, t) => s + (t.r as number), 0) / withR.length) * 100) / 100 : null,
      rTrades: withR.length,
      netByCurrency,
      converted: converted ? { currency: converted.currency, total: converted.total, missing: converted.missing, method: converted.method } : null,
    },
    accountCounts: [...statusCounts.entries()].map(([status, count]) => ({ status, count })),
    recentTrades,
    economics: economics(txns.map((t) => ({ ...t, kind: t.kind as TransactionKind }))),
    isEmpty: accounts.length === 0 && allFacts.length === 0,
  };
}

/* ---------------------------- Filter dropdowns ---------------------------- */

export type FilterOptions = {
  accounts: { id: string; nickname: string; currency: string }[];
  firms: { id: string; name: string }[];
  phases: { id: string; name: string; accountId: string }[];
  strategies: { id: string; name: string; kind: string }[];
  instruments: { id: string; symbol: string }[];
};

/** Dropdown data for an analytics/calendar filter bar. Read-only; these tables belong to other engineers. */
export async function loadFilterOptions(assetClass: AssetClass): Promise<FilterOptions> {
  const [accounts, firms, strategies, instruments] = await Promise.all([
    db().select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, currency: schema.tjAccounts.currency }).from(schema.tjAccounts).where(eq(schema.tjAccounts.assetClass, assetClass)),
    db().select({ id: schema.tjPropFirms.id, name: schema.tjPropFirms.name }).from(schema.tjPropFirms),
    db().select({ id: schema.tjStrategies.id, name: schema.tjStrategies.name, kind: schema.tjStrategies.kind }).from(schema.tjStrategies),
    db().select({ id: schema.tjInstruments.id, symbol: schema.tjInstruments.symbol }).from(schema.tjInstruments).where(eq(schema.tjInstruments.assetClass, assetClass)),
  ]);
  const accountIds = accounts.map((a) => a.id);
  const phases = accountIds.length
    ? await db().select({ id: schema.tjAccountPhases.id, name: schema.tjAccountPhases.name, accountId: schema.tjAccountPhases.accountId }).from(schema.tjAccountPhases).where(inArray(schema.tjAccountPhases.accountId, accountIds))
    : [];
  return { accounts, firms, phases, strategies, instruments };
}
