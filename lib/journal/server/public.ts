import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { db, schema } from "@/db";
import { TAGS } from "@/lib/cache";
import { getMediaByIds, type MediaItem } from "@/lib/media/service";
import type { AssetClass, Direction, PublicAccountField } from "../constants";
import { byCurrency, equityCurve, type CurvePoint, daily, groupBy, type GroupRow, holdBucket, HOLD_BUCKETS, rDistribution, summarize, type Summary } from "../calc/metrics";
import { convertTotals, type Converted, type FxRate } from "../calc/fx";
import { monthEnd, monthStart } from "../calc/time";
import { evaluatePhase, parseRules, type PhaseEvaluation, type PhaseRules } from "../calc/rules";
import { goalInputs, hasGoals, type GoalInputs } from "../calc/goals";
import { periodReport, type PeriodReport } from "../reports";
import { loadJournalSettings } from "./common";
import type { JournalSettings } from "../settings-schema";
import { loadTradeFacts, type FactFilter, type JournalTradeFact } from "./facts";

/**
 * Public, read-only data for the reader-facing journal.
 *
 * Every exported `get*` function here is the one, single "use cache" +
 * cacheLife("max") + cacheTag(TAGS.journal) boundary for that read, and does
 * nothing but call the matching uncached `load*` function. The `load*`
 * functions hold the real logic and call *uncached* shared helpers
 * (loadJournalSettings, loadTradeFacts with publishedOnly: true) rather than
 * the shared cached wrappers (getJournalSettings, getPublicTradeFacts) —
 * nesting a "use cache" call inside another breaks under cacheComponents in
 * this Next version (a shared-code gap, reported separately), and calling
 * the uncached loaders also makes every `load*` function here directly
 * testable without a cacheComponents runtime (see tests/journal-public.test.ts).
 *
 * Privacy: every `load*` function below reaches the database only through
 * loadTradeFacts({ ...filter, publishedOnly: true }) (published trades,
 * accounts masked unless public/partial) or through its own query filtered
 * to publication = "published" / visibility in (public, partial). Never
 * selected or returned: privateNotes, externalRef, account notes, or
 * tj_transactions (receipts/cash flows).
 */

const FAR_PAST = "0001-01-01";
const FAR_FUTURE = "9999-12-31";

function metricOpts(settings: JournalSettings) {
  return { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount };
}

async function loadPublishedTrades(filter: Omit<FactFilter, "publishedOnly" | "includeAll"> = {}): Promise<JournalTradeFact[]> {
  return loadTradeFacts({ ...filter, publishedOnly: true });
}

/* ------------------------------- Settings -------------------------------- */

export async function getPublicJournalSettings(): Promise<JournalSettings> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadJournalSettings();
}

/* --------------------------------- FX ------------------------------------ */

export async function loadPublicFxRates(): Promise<FxRate[]> {
  const rows = await db().select().from(schema.tjFxRates);
  return rows.map((r) => ({ from: r.fromCurrency, to: r.toCurrency, rate: r.rate, asOf: r.asOf }));
}

export async function getPublicFxRates(): Promise<FxRate[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicFxRates();
}

/** Converts a set of per-currency net totals to the reporting currency, or reports what's missing. */
export async function convertToReportingCurrency(amounts: { currency: string; amount: number }[]): Promise<Converted> {
  const [settings, rates] = await Promise.all([loadJournalSettings(), loadPublicFxRates()]);
  return convertTotals(amounts, settings.reportingCurrency, rates);
}

/* ------------------------------ All-time report --------------------------- */

/** An all-time PeriodReport for one division, built only from published trades. */
export async function loadDivisionReport(assetClass: AssetClass): Promise<PeriodReport> {
  const settings = await loadJournalSettings();
  const trades = await loadPublishedTrades({ assetClass });
  return periodReport(trades, FAR_PAST, FAR_FUTURE, metricOpts(settings));
}

export async function getDivisionReport(assetClass: AssetClass): Promise<PeriodReport> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadDivisionReport(assetClass);
}

export type CombinedOverview = {
  forex: PeriodReport;
  crypto: PeriodReport;
  trades: number;
  netR: number | null;
  winRate: number | null;
  netMoney: Converted | null;
};

/** R-based figures are combined directly; money is combined only via convertTotals. */
export async function loadCombinedOverview(): Promise<CombinedOverview> {
  const [forex, crypto] = await Promise.all([loadDivisionReport("forex"), loadDivisionReport("crypto")]);
  const trades = forex.trades + crypto.trades;
  const rTrades = forex.rTrades + crypto.rTrades;
  const netR = rTrades ? Math.round(((forex.netR ?? 0) + (crypto.netR ?? 0)) * 100) / 100 : null;
  const wins = forex.wins + crypto.wins;
  const losses = forex.losses + crypto.losses;
  const winRate = wins + losses ? Math.round((wins / (wins + losses)) * 10000) / 100 : null;
  const amounts = [...forex.byCurrency, ...crypto.byCurrency].map((c) => ({ currency: c.currency, amount: c.summary.net }));
  const netMoney = amounts.length ? await convertToReportingCurrency(amounts) : null;
  return { forex, crypto, trades, netR, winRate, netMoney };
}

export async function getCombinedOverview(): Promise<CombinedOverview> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadCombinedOverview();
}

/* -------------------------------- Landing --------------------------------- */

export async function loadRecentPublicTrades(assetClass: AssetClass | undefined, limit: number): Promise<JournalTradeFact[]> {
  const trades = await loadPublishedTrades(assetClass ? { assetClass } : {});
  return trades.slice().reverse().slice(0, limit);
}

export async function getRecentPublicTrades(assetClass: AssetClass | undefined, limit: number): Promise<JournalTradeFact[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadRecentPublicTrades(assetClass, limit);
}

/* ------------------------------- Accounts ---------------------------------- */

export type PublicAccountCard = {
  slug: string;
  nickname: string;
  assetClass: AssetClass;
  accountKind: string;
  challengeType: string;
  status: string;
  visibility: string;
  firmName: string | null;
  currency: string;
};

function accountShows(visibility: string, fields: Record<string, boolean>, field: PublicAccountField): boolean {
  return visibility === "public" || (visibility === "partial" && fields[field] === true);
}

export async function loadPublicAccounts(assetClass?: AssetClass): Promise<PublicAccountCard[]> {
  const where = assetClass
    ? and(inArray(schema.tjAccounts.visibility, ["public", "partial"]), eq(schema.tjAccounts.assetClass, assetClass))
    : inArray(schema.tjAccounts.visibility, ["public", "partial"]);
  const rows = await db()
    .select({
      slug: schema.tjAccounts.slug,
      nickname: schema.tjAccounts.nickname,
      assetClass: schema.tjAccounts.assetClass,
      accountKind: schema.tjAccounts.accountKind,
      challengeType: schema.tjAccounts.challengeType,
      status: schema.tjAccounts.status,
      visibility: schema.tjAccounts.visibility,
      publicFields: schema.tjAccounts.publicFields,
      currency: schema.tjAccounts.currency,
      firmName: schema.tjPropFirms.name,
      createdAt: schema.tjAccounts.createdAt,
    })
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(where)
    .orderBy(asc(schema.tjAccounts.createdAt));

  return rows.map((r) => {
    const fields = r.publicFields ?? {};
    const showFirm = accountShows(r.visibility, fields, "firm");
    return {
      slug: r.slug,
      nickname: r.nickname,
      assetClass: r.assetClass,
      accountKind: r.accountKind,
      challengeType: r.challengeType,
      status: r.status,
      visibility: r.visibility,
      firmName: showFirm ? r.firmName : null,
      currency: r.currency,
    };
  });
}

export async function getPublicAccounts(assetClass?: AssetClass): Promise<PublicAccountCard[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicAccounts(assetClass);
}

export type PublicPhase = { name: string; kind: string; status: string; startedOn: string | null; endedOn: string | null };

export type PublicAccountDetail = {
  slug: string;
  nickname: string;
  assetClass: AssetClass;
  accountKind: string;
  challengeType: string;
  platform: string;
  status: string;
  visibility: string;
  currency: string;
  publicNotes: string;
  firmName: string | null;
  firmSlug: string | null;
  size: { accountSize: number | null; startingBalance: number } | null;
  balance: { recordedBalance: number | null; recordedEquity: number | null; recordedAt: string | null } | null;
  pnl: { net: number | null; trades: number } | null;
  phases: PublicPhase[] | null;
  currentPhase: PublicPhase | null;
  rules: PhaseEvaluation | null;
  showTrades: boolean;
  trades: JournalTradeFact[];
};

function hasAnyRule(rules: PhaseRules): boolean {
  return Boolean(
    rules.profitTarget ||
      rules.dailyLoss ||
      rules.maxDrawdown ||
      rules.minTradingDays ||
      rules.maxTradingDays ||
      rules.consistency ||
      rules.maxLeverage ||
      rules.maxPositionSize ||
      rules.allowedInstruments.length ||
      rules.newsTrading ||
      rules.weekendHolding ||
      rules.custom.length,
  );
}

export async function loadPublicAccountBySlug(slug: string): Promise<PublicAccountDetail | null> {
  const [row] = await db()
    .select({
      id: schema.tjAccounts.id,
      slug: schema.tjAccounts.slug,
      nickname: schema.tjAccounts.nickname,
      assetClass: schema.tjAccounts.assetClass,
      accountKind: schema.tjAccounts.accountKind,
      challengeType: schema.tjAccounts.challengeType,
      platform: schema.tjAccounts.platform,
      status: schema.tjAccounts.status,
      visibility: schema.tjAccounts.visibility,
      publicFields: schema.tjAccounts.publicFields,
      currency: schema.tjAccounts.currency,
      publicNotes: schema.tjAccounts.publicNotes,
      accountSize: schema.tjAccounts.accountSize,
      startingBalance: schema.tjAccounts.startingBalance,
      recordedBalance: schema.tjAccounts.recordedBalance,
      recordedEquity: schema.tjAccounts.recordedEquity,
      recordedAt: schema.tjAccounts.recordedAt,
      timezone: schema.tjAccounts.timezone,
      dailyResetTime: schema.tjAccounts.dailyResetTime,
      warningThresholdPct: schema.tjAccounts.warningThresholdPct,
      firmName: schema.tjPropFirms.name,
      firmSlug: schema.tjPropFirms.slug,
    })
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(and(eq(schema.tjAccounts.slug, slug), inArray(schema.tjAccounts.visibility, ["public", "partial"])))
    .limit(1);
  if (!row) return null;
  const account = row;
  const firm = { name: row.firmName, slug: row.firmSlug };
  const fields = account.publicFields ?? {};
  const show = (f: PublicAccountField) => accountShows(account.visibility, fields, f);

  const phaseRows = await db().select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.accountId, account.id)).orderBy(asc(schema.tjAccountPhases.position));

  const toPublicPhase = (p: (typeof phaseRows)[number]): PublicPhase => ({
    name: p.name,
    kind: p.kind,
    status: p.status,
    startedOn: p.startedOn ?? null,
    endedOn: p.endedOn ?? null,
  });

  const showTrades = show("trades");
  const needsTrades = showTrades || show("pnl") || show("rules");
  const accountTrades = needsTrades ? await loadPublishedTrades({ accountIds: [account.id] }) : [];

  let pnl: PublicAccountDetail["pnl"] = null;
  if (show("pnl")) {
    const net = accountTrades.reduce((sum, t) => sum + (t.net ?? 0), 0);
    pnl = { net: accountTrades.length ? Math.round(net * 100) / 100 : null, trades: accountTrades.length };
  }

  let rules: PhaseEvaluation | null = null;
  const currentPhase = phaseRows.find((p) => p.status === "active") ?? phaseRows[phaseRows.length - 1] ?? null;
  if (show("rules") && currentPhase) {
    const parsed = parseRules(currentPhase.rules);
    if (hasAnyRule(parsed)) {
      const phaseTrades = accountTrades.filter((t) => t.phaseId === currentPhase.id);
      rules = evaluatePhase({
        rules: parsed,
        startingBalance: currentPhase.startingBalance,
        trades: phaseTrades,
        timeZone: account.timezone,
        resetTime: account.dailyResetTime,
        warningPct: account.warningThresholdPct,
      });
    }
  }

  return {
    slug: account.slug,
    nickname: account.nickname,
    assetClass: account.assetClass,
    accountKind: account.accountKind,
    challengeType: account.challengeType,
    platform: account.platform,
    status: account.status,
    visibility: account.visibility,
    currency: account.currency,
    publicNotes: account.publicNotes,
    firmName: show("firm") ? firm.name : null,
    firmSlug: show("firm") ? firm.slug : null,
    size: show("size") ? { accountSize: account.accountSize, startingBalance: account.startingBalance } : null,
    balance: show("balance")
      ? { recordedBalance: account.recordedBalance, recordedEquity: account.recordedEquity, recordedAt: account.recordedAt ? account.recordedAt.toISOString() : null }
      : null,
    pnl,
    phases: show("phase") ? phaseRows.map(toPublicPhase) : null,
    currentPhase: show("phase") && currentPhase ? toPublicPhase(currentPhase) : null,
    rules,
    showTrades,
    trades: showTrades ? accountTrades : [],
  };
}

export async function getPublicAccountBySlug(slug: string): Promise<PublicAccountDetail | null> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicAccountBySlug(slug);
}

/* ------------------------------ Account goals ----------------------------- */

export type PublicAccountGoals = {
  slug: string;
  nickname: string;
  firmName: string | null;
  phaseName: string | null;
  inputs: GoalInputs;
  /** When the inputs were prepared: the first paint uses it, then the browser applies the real time. */
  preparedAt: string;
};

/**
 * Goals (target, drawdown floor, daily-loss floor) for active accounts that
 * show their rules publicly. Equity needs figures too, so a partly public
 * account must also allow "balance" and "pnl". Only published trades count.
 */
export async function loadPublicAccountGoals(filter: { assetClass?: AssetClass; slug?: string } = {}): Promise<PublicAccountGoals[]> {
  const where = [inArray(schema.tjAccounts.visibility, ["public", "partial"]), eq(schema.tjAccounts.status, "active")];
  if (filter.assetClass) where.push(eq(schema.tjAccounts.assetClass, filter.assetClass));
  if (filter.slug) where.push(eq(schema.tjAccounts.slug, filter.slug));
  const rows = await db()
    .select({
      id: schema.tjAccounts.id,
      slug: schema.tjAccounts.slug,
      nickname: schema.tjAccounts.nickname,
      visibility: schema.tjAccounts.visibility,
      publicFields: schema.tjAccounts.publicFields,
      currency: schema.tjAccounts.currency,
      recordedBalance: schema.tjAccounts.recordedBalance,
      recordedEquity: schema.tjAccounts.recordedEquity,
      recordedAt: schema.tjAccounts.recordedAt,
      timezone: schema.tjAccounts.timezone,
      dailyResetTime: schema.tjAccounts.dailyResetTime,
      firmName: schema.tjPropFirms.name,
    })
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(and(...where))
    .orderBy(asc(schema.tjAccounts.createdAt));

  const out: PublicAccountGoals[] = [];
  for (const row of rows) {
    const fields = row.publicFields ?? {};
    const show = (f: PublicAccountField) => accountShows(row.visibility, fields, f);
    if (!show("rules") || !show("balance") || !show("pnl")) continue;
    const phases = await db().select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.accountId, row.id)).orderBy(asc(schema.tjAccountPhases.position));
    const phase = phases.find((p) => p.status === "active");
    if (!phase) continue;
    const rules = parseRules(phase.rules);
    if (!hasGoals(rules)) continue;
    const [trades, snapshots] = await Promise.all([
      loadPublishedTrades({ accountIds: [row.id] }),
      db().select().from(schema.tjAccountSnapshots).where(eq(schema.tjAccountSnapshots.accountId, row.id)),
    ]);
    const readings = [
      ...snapshots.map((s) => ({ equity: s.equity, balance: s.balance, takenAt: s.takenAt })),
      ...(row.recordedAt && (row.recordedEquity !== null || row.recordedBalance !== null)
        ? [{ equity: row.recordedEquity, balance: row.recordedBalance, takenAt: row.recordedAt }]
        : []),
    ];
    out.push({
      slug: row.slug,
      nickname: row.nickname,
      firmName: show("firm") ? row.firmName : null,
      phaseName: show("phase") ? phase.name : null,
      inputs: goalInputs({
        rules,
        startingBalance: phase.startingBalance,
        currency: row.currency,
        timeZone: row.timezone,
        resetTime: row.dailyResetTime,
        trades: trades.filter((t) => t.phaseId === phase.id),
        readings,
      }),
      preparedAt: new Date().toISOString(),
    });
  }
  return out;
}

export async function getPublicAccountGoals(filter: { assetClass?: AssetClass; slug?: string } = {}): Promise<PublicAccountGoals[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicAccountGoals(filter);
}

/* ----------------------------- Division snapshot --------------------------- */

export type DivisionSnapshot = {
  assetClass: AssetClass;
  trades: JournalTradeFact[];
  mainCurrency: string | null;
  summary: Summary | null;
  byCurrency: { currency: string; summary: Summary }[];
  equity: CurvePoint[];
  /** One row per month present (the DayRow's `date` field holds a "YYYY-MM" key here). */
  monthly: { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null }[];
  sessionRows: GroupRow[];
  instrumentRows: GroupRow[];
  longShort: { long: Summary | null; short: Summary | null };
  holdBuckets: { key: string; count: number }[];
  rDist: { key: string; count: number }[];
  recentTrades: JournalTradeFact[];
};

export async function loadDivisionSnapshot(assetClass: AssetClass): Promise<DivisionSnapshot> {
  const settings = await loadJournalSettings();
  const opts = metricOpts(settings);
  const trades = await loadPublishedTrades({ assetClass });
  const byCur = [...byCurrency(trades)].map(([currency, list]) => ({ currency, summary: summarize(list, opts), count: list.length }));
  byCur.sort((a, b) => b.count - a.count);
  const mainCurrency = byCur[0]?.currency ?? null;
  const main = mainCurrency ? trades.filter((t) => t.currency === mainCurrency) : [];

  return {
    assetClass,
    trades,
    mainCurrency,
    summary: mainCurrency ? summarize(main, opts) : null,
    byCurrency: byCur.map(({ currency, summary }) => ({ currency, summary })),
    equity: equityCurve(main),
    monthly: daily(main, (t) => (t as JournalTradeFact).tradeDate.slice(0, 7), opts),
    sessionRows: groupBy(main, (t) => t.session ?? null, opts),
    instrumentRows: groupBy(main, (t) => t.instrument, opts),
    longShort: {
      long: main.some((t) => t.direction === "long") ? summarize(main.filter((t) => t.direction === "long"), opts) : null,
      short: main.some((t) => t.direction === "short") ? summarize(main.filter((t) => t.direction === "short"), opts) : null,
    },
    holdBuckets: HOLD_BUCKETS.map((b) => ({ key: b.key, count: main.filter((t) => holdBucket(t) === b.key).length })),
    rDist: rDistribution(main),
    recentTrades: trades.slice().reverse().slice(0, 8),
  };
}

export async function getDivisionSnapshot(assetClass: AssetClass): Promise<DivisionSnapshot> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadDivisionSnapshot(assetClass);
}

/* -------------------------------- Trade log --------------------------------- */

export const TRADES_PAGE_SIZE = 20;

export type TradeLogFilter = { month?: string; direction?: Direction };

export async function loadPublicTradeMonths(assetClass: AssetClass): Promise<string[]> {
  const trades = await loadPublishedTrades({ assetClass });
  return [...new Set(trades.map((t) => t.tradeDate.slice(0, 7)))].sort().reverse();
}

export async function getPublicTradeMonths(assetClass: AssetClass): Promise<string[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicTradeMonths(assetClass);
}

export async function loadPublicTradeLog(
  assetClass: AssetClass,
  page: number,
  filter: TradeLogFilter = {},
): Promise<{ trades: JournalTradeFact[]; total: number; pages: number }> {
  const factFilter: Omit<FactFilter, "publishedOnly" | "includeAll"> = { assetClass };
  if (filter.month) {
    factFilter.from = monthStart(`${filter.month}-01`);
    factFilter.to = monthEnd(`${filter.month}-01`);
  }
  if (filter.direction) factFilter.direction = filter.direction;
  const all = (await loadPublishedTrades(factFilter)).slice().reverse();
  const pages = Math.max(1, Math.ceil(all.length / TRADES_PAGE_SIZE));
  const start = (Math.max(1, page) - 1) * TRADES_PAGE_SIZE;
  return { trades: all.slice(start, start + TRADES_PAGE_SIZE), total: all.length, pages };
}

export async function getPublicTradeLog(
  assetClass: AssetClass,
  page: number,
  filter: TradeLogFilter = {},
): Promise<{ trades: JournalTradeFact[]; total: number; pages: number }> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicTradeLog(assetClass, page, filter);
}

/* -------------------------------- Calendar ----------------------------------- */

export type CalendarDay = { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null };

export async function loadPublicCalendarMonth(
  assetClass: AssetClass,
  monthKey: string,
): Promise<{ days: CalendarDay[]; monthKey: string; monthsWithTrades: string[] }> {
  const settings = await loadJournalSettings();
  const opts = metricOpts(settings);
  const from = monthStart(`${monthKey}-01`);
  const to = monthEnd(`${monthKey}-01`);
  const [trades, months] = await Promise.all([loadPublishedTrades({ assetClass, from, to }), loadPublicTradeMonths(assetClass)]);
  return { days: daily(trades, (t) => (t as JournalTradeFact).tradeDate, opts), monthKey, monthsWithTrades: months };
}

export async function getPublicCalendarMonth(assetClass: AssetClass, monthKey: string): Promise<{ days: CalendarDay[]; monthKey: string; monthsWithTrades: string[] }> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicCalendarMonth(assetClass, monthKey);
}

/* ------------------------------ Trade detail --------------------------------- */

export type TradeMediaItem = { kind: string; caption: string; media: MediaItem };

export type PublicTradeDetail = {
  id: string;
  slug: string;
  assetClass: AssetClass;
  instrument: string;
  direction: Direction;
  tradeDate: string;
  openedAt: string;
  closedAt: string | null;
  currency: string;
  entryPrice: number;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  quantity: number;
  initialRisk: number | null;
  riskPct: number | null;
  plannedRr: number | null;
  realizedR: number | null;
  grossPnl: number | null;
  commission: number;
  financing: number;
  otherCosts: number;
  netPnl: number | null;
  pips: number | null;
  leverage: number | null;
  session: string | null;
  timeframe: string;
  marketBias: string;
  entryModel: string;
  planFollowed: string | null;
  followedRules: boolean | null;
  emotionBefore: string;
  emotionDuring: string;
  emotionAfter: string;
  entryReason: string;
  exitReason: string;
  notes: string;
  lesson: string;
  strategies: string[];
  setups: string[];
  mistakes: string[];
  accountNickname: string;
  accountSlug: string | null;
  accountVisibility: string;
  firmName: string | null;
  phaseName: string | null;
  media: TradeMediaItem[];
  prev: { slug: string; tradeDate: string } | null;
  next: { slug: string; tradeDate: string } | null;
};

export async function loadPublicTradeBySlug(assetClass: AssetClass, slug: string): Promise<PublicTradeDetail | null> {
  const t = schema.tjTrades;
  const [row] = await db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      direction: t.direction,
      tradeDate: t.tradeDate,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      currency: t.currency,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      quantity: t.quantity,
      initialRisk: t.initialRisk,
      riskPct: t.riskPct,
      plannedRr: t.plannedRr,
      realizedR: t.realizedR,
      grossPnl: t.grossPnl,
      commission: t.commission,
      financing: t.financing,
      otherCosts: t.otherCosts,
      netPnl: t.netPnl,
      session: t.session,
      timeframe: t.timeframe,
      marketBias: t.marketBias,
      entryModel: t.entryModel,
      planFollowed: t.planFollowed,
      followedRules: t.followedRules,
      emotionBefore: t.emotionBefore,
      emotionDuring: t.emotionDuring,
      emotionAfter: t.emotionAfter,
      entryReason: t.entryReason,
      exitReason: t.exitReason,
      notes: t.notes,
      lesson: t.lesson,
      instrument: schema.tjInstruments.symbol,
      accountId: schema.tjAccounts.id,
      accountSlug: schema.tjAccounts.slug,
      accountNickname: schema.tjAccounts.nickname,
      accountVisibility: schema.tjAccounts.visibility,
      publicFields: schema.tjAccounts.publicFields,
      firmId: schema.tjAccounts.firmId,
      firmName: schema.tjPropFirms.name,
      phaseName: schema.tjAccountPhases.name,
      pips: schema.tjForexDetails.pips,
      leverage: schema.tjCryptoDetails.leverage,
    })
    .from(t)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .leftJoin(schema.tjAccountPhases, eq(schema.tjAccountPhases.id, t.phaseId))
    .leftJoin(schema.tjForexDetails, eq(schema.tjForexDetails.tradeId, t.id))
    .leftJoin(schema.tjCryptoDetails, eq(schema.tjCryptoDetails.tradeId, t.id))
    .where(and(eq(t.slug, slug), eq(t.assetClass, assetClass), eq(t.publication, "published")))
    .limit(1);
  if (!row) return null;

  const fields = row.publicFields ?? {};
  const showAccount = row.accountVisibility === "public" || row.accountVisibility === "partial";
  const showFirm = row.accountVisibility === "public" || (row.accountVisibility === "partial" && fields.firm === true);

  const [strategyRows, tagRows, mediaRows] = await Promise.all([
    db()
      .select({ name: schema.tjStrategies.name, kind: schema.tjStrategies.kind })
      .from(schema.tjTradeStrategies)
      .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
      .where(eq(schema.tjTradeStrategies.tradeId, row.id)),
    db()
      .select({ name: schema.tjTags.name, kind: schema.tjTags.kind })
      .from(schema.tjTradeTags)
      .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
      .where(eq(schema.tjTradeTags.tradeId, row.id)),
    db()
      .select({ mediaId: schema.tjTradeMedia.mediaId, kind: schema.tjTradeMedia.kind, caption: schema.tjTradeMedia.caption, position: schema.tjTradeMedia.position })
      .from(schema.tjTradeMedia)
      .where(eq(schema.tjTradeMedia.tradeId, row.id))
      .orderBy(asc(schema.tjTradeMedia.position)),
  ]);

  const mediaMap = await getMediaByIds(mediaRows.map((m) => m.mediaId));
  const media: TradeMediaItem[] = mediaRows.flatMap((m) => {
    const item = mediaMap.get(m.mediaId);
    return item ? [{ kind: m.kind, caption: m.caption, media: item }] : [];
  });

  // Neighbouring published trades of the same division, ordered by trade date.
  const siblings = await db()
    .select({ id: t.id, slug: t.slug, tradeDate: t.tradeDate })
    .from(t)
    .where(and(eq(t.assetClass, assetClass), eq(t.publication, "published")))
    .orderBy(asc(t.tradeDate), asc(t.openedAt), asc(t.id));
  const index = siblings.findIndex((s) => s.id === row.id);
  const prev = index > 0 ? siblings[index - 1] : null;
  const next = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;

  const strategies = strategyRows.filter((s) => s.kind === "strategy").map((s) => s.name);
  const setups = strategyRows.filter((s) => s.kind === "setup").map((s) => s.name);
  const mistakes = tagRows.filter((tg) => tg.kind === "mistake").map((tg) => tg.name);

  return {
    id: row.id,
    slug: row.slug,
    assetClass: row.assetClass,
    instrument: row.instrument,
    direction: row.direction,
    tradeDate: row.tradeDate,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    currency: row.currency,
    entryPrice: row.entryPrice,
    exitPrice: row.exitPrice,
    stopLoss: row.stopLoss,
    takeProfit: row.takeProfit,
    quantity: row.quantity,
    initialRisk: row.initialRisk,
    riskPct: row.riskPct,
    plannedRr: row.plannedRr,
    realizedR: row.realizedR,
    grossPnl: row.grossPnl,
    commission: row.commission,
    financing: row.financing,
    otherCosts: row.otherCosts,
    netPnl: row.netPnl,
    pips: row.pips,
    leverage: row.leverage,
    session: row.session,
    timeframe: row.timeframe,
    marketBias: row.marketBias,
    entryModel: row.entryModel,
    planFollowed: row.planFollowed,
    followedRules: row.followedRules,
    emotionBefore: row.emotionBefore,
    emotionDuring: row.emotionDuring,
    emotionAfter: row.emotionAfter,
    entryReason: row.entryReason,
    exitReason: row.exitReason,
    notes: row.notes,
    lesson: row.lesson,
    strategies,
    setups,
    mistakes,
    accountNickname: showAccount ? row.accountNickname : "Private account",
    accountSlug: showAccount ? row.accountSlug : null,
    accountVisibility: row.accountVisibility,
    firmName: showFirm ? row.firmName : null,
    phaseName: showAccount ? row.phaseName : null,
    media,
    prev: prev ? { slug: prev.slug, tradeDate: prev.tradeDate } : null,
    next: next ? { slug: next.slug, tradeDate: next.tradeDate } : null,
  };
}

export async function getPublicTradeBySlug(assetClass: AssetClass, slug: string): Promise<PublicTradeDetail | null> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadPublicTradeBySlug(assetClass, slug);
}

