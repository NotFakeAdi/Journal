import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { positionNotional, quantityUnitLabel } from "@/components/app/trades/trade-position";
import type { AssetClass } from "../journal/constants";
import { ACCOUNT_KIND_LABELS, MONTHLY_REFLECTION_SECTIONS, WEEKLY_REFLECTION_SECTIONS } from "../journal/constants";
import { byCurrency, closeTime, equityCurve, isEligible, sortByClose, type MetricOptions, type Summary } from "../journal/calc/metrics";
import { periodReport, type BreakdownRow, type PeriodReport, type Ranked, type RankedRow, type ReviewReport, type TradeRef } from "../journal/reports";
import { getReview, getReviewReport } from "../journal/server/reviews";
import { loadJournalSettings } from "../journal/server/common";
import { loadTradeFacts } from "../journal/server/facts";
import { shareMediaPath } from "./codes";
import {
  allowedMediaKinds,
  allows,
  effectivePermissions,
  normalizePermissions,
  reflectionSectionPermission,
  REVIEW_BLOCK_PERMISSION,
  type PermissionFlags,
  type ReviewBlock,
} from "./permissions";
import { reportParamsSchema, type ShareRecord } from "./service";
import type {
  ReportScope,
  SharedBreakdownRow,
  SharedGroupRow,
  SharedMedia,
  SharedPeriodReport,
  SharedRanked,
  SharedRankedRow,
  SharedReviewReport,
  SharedReviewTradeRef,
  SharedTrade,
  SharedTradeRef,
  ShareResourceType,
  ShareView,
} from "./types";

/**
 * Guest projections: the only way share data leaves the server.
 *
 * Each view is built field by field from the share's permission flags
 * (lib/share/permissions.ts): a field whose category is not granted is never
 * copied, so it is absent from the object (no key, no null) and from any
 * props rendered from it. Queries select explicit column lists, so a column
 * added to a table later is not shared by accident.
 *
 * Never included under any flags: private notes, account nickname/number
 * (externalRef)/notes/balances/size, firm, phase, transactions, receipts,
 * other trades, trade ids or slugs, account groupings, and any media not
 * attached to the shared trade or of a kind the share does not grant.
 */

async function metricOptions(): Promise<MetricOptions> {
  const settings = await loadJournalSettings();
  return { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount };
}

function scopeFilter(scope: ReportScope): { assetClass?: AssetClass } {
  return scope === "combined" ? {} : { assetClass: scope };
}

/** What to project: the share's one resource (or, for the owner's preview, the resource being shared). */
export type ProjectionTarget = {
  resourceType: ShareResourceType;
  resourceId: string | null;
  params: Record<string, unknown>;
  title: string;
  /** URL of one of the trade's screenshots: the guest route for a share, the owner route for a preview. */
  mediaUrl: (mediaId: string) => string;
};

/** The flags a share grants (stored flags, or the legacy includeNotes/includeMedia derivation). */
export function shareFlags(share: Pick<ShareRecord, "resourceType" | "permissions" | "includeNotes" | "includeMedia">): PermissionFlags {
  return effectivePermissions(share.resourceType, share.permissions, { includeNotes: share.includeNotes, includeMedia: share.includeMedia });
}

/* --------------------------------- Trade --------------------------------- */

export async function projectTrade(tradeId: string, title: string, flags: PermissionFlags, mediaUrl: (id: string) => string): Promise<ShareView | null> {
  const f = normalizePermissions("trade", flags);
  const t = schema.tjTrades;
  const i = schema.tjInstruments;
  // privateNotes is deliberately not selected: no permission can reach it.
  const [row] = await db()
    .select({
      id: t.id,
      assetClass: t.assetClass,
      direction: t.direction,
      status: t.status,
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
      entryModels: t.entryModels,
      analysisTimeframes: t.analysisTimeframes,
      confluences: t.confluences,
      sizeInput: t.sizeInput,
      planFollowed: t.planFollowed,
      followedRules: t.followedRules,
      executionRating: t.executionRating,
      disciplineRating: t.disciplineRating,
      emotionBefore: t.emotionBefore,
      emotionDuring: t.emotionDuring,
      emotionAfter: t.emotionAfter,
      thesis: t.thesis,
      entryReason: t.entryReason,
      exitReason: t.exitReason,
      notes: t.notes,
      lesson: t.lesson,
      instrument: i.symbol,
      quantityUnit: i.quantityUnit,
      baseAsset: i.baseAsset,
      quoteCurrency: i.quoteCurrency,
      instrumentContractType: i.contractType,
      instrumentContractSize: i.contractSize,
      accountKind: schema.tjAccounts.accountKind,
      pips: schema.tjForexDetails.pips,
      forexContractSize: schema.tjForexDetails.contractSize,
      leverage: schema.tjCryptoDetails.leverage,
      cryptoContractSize: schema.tjCryptoDetails.contractSize,
      cryptoContractType: schema.tjCryptoDetails.contractType,
    })
    .from(t)
    .innerJoin(i, eq(i.id, t.instrumentId))
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .leftJoin(schema.tjForexDetails, eq(schema.tjForexDetails.tradeId, t.id))
    .leftJoin(schema.tjCryptoDetails, eq(schema.tjCryptoDetails.tradeId, t.id))
    .where(and(eq(t.id, tradeId), isNull(t.deletedAt)))
    .limit(1);
  if (!row) return null;

  const wantStrategies = f.strategy;
  const mediaKinds = allowedMediaKinds(f);
  const [strategyRows, mistakeRows, media] = await Promise.all([
    wantStrategies
      ? db()
          .select({ name: schema.tjStrategies.name, kind: schema.tjStrategies.kind })
          .from(schema.tjTradeStrategies)
          .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
          .where(eq(schema.tjTradeStrategies.tradeId, row.id))
      : Promise.resolve([]),
    f.mistakes
      ? db()
          .select({ name: schema.tjTags.name })
          .from(schema.tjTradeTags)
          .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
          .where(and(eq(schema.tjTradeTags.tradeId, row.id), eq(schema.tjTags.kind, "mistake")))
      : Promise.resolve([]),
    mediaKinds.length ? tradeMedia(row.id, mediaKinds, mediaUrl) : Promise.resolve(null),
  ]);

  const trade: SharedTrade = { assetClass: row.assetClass };

  if (f.execution) {
    const kindLabel = ACCOUNT_KIND_LABELS[row.accountKind as keyof typeof ACCOUNT_KIND_LABELS];
    trade.instrument = row.instrument;
    trade.direction = row.direction;
    trade.status = row.status;
    trade.accountLabel = kindLabel ? `${kindLabel} account` : "Trading account";
    trade.tradeDate = row.tradeDate;
    trade.openedAt = row.openedAt.toISOString();
    trade.closedAt = row.closedAt ? row.closedAt.toISOString() : null;
    trade.session = row.session;
  }
  if (f.prices) {
    trade.entryPrice = row.entryPrice;
    trade.exitPrice = row.exitPrice;
    trade.stopLoss = row.stopLoss;
    trade.takeProfit = row.takeProfit;
  }
  if (f.size) {
    const position = {
      assetClass: row.assetClass,
      quantity: row.quantity,
      entryPrice: row.entryPrice,
      contractSize: row.forexContractSize ?? row.cryptoContractSize ?? row.instrumentContractSize,
      contractType: row.cryptoContractType ?? row.instrumentContractType,
      quantityUnit: row.quantityUnit,
      baseAsset: row.baseAsset,
    };
    const notional = positionNotional(position);
    trade.quantity = row.quantity;
    trade.quantityLabel = quantityUnitLabel(position);
    trade.notional = notional !== null && row.quoteCurrency ? { amount: notional, currency: row.quoteCurrency } : null;
    trade.leverage = row.leverage ?? null;
    trade.sizeInput = row.sizeInput ? { unit: row.sizeInput.unit, amount: row.sizeInput.amount, currency: row.sizeInput.currency, price: row.sizeInput.price } : null;
  }
  if (f.risk) {
    trade.initialRisk = row.initialRisk;
    trade.riskPct = row.riskPct;
    trade.plannedRr = row.plannedRr;
    trade.realizedR = row.realizedR;
  }
  if (f.pnl) {
    trade.grossPnl = row.grossPnl;
    trade.commission = row.commission;
    trade.financing = row.financing;
    trade.otherCosts = row.otherCosts;
    trade.netPnl = row.netPnl;
    trade.pips = row.pips ?? null;
  }
  if (f.pnl || f.risk) trade.currency = row.currency;
  if (f.strategy) {
    trade.strategies = strategyRows.filter((s) => s.kind !== "setup").map((s) => s.name);
    trade.setups = strategyRows.filter((s) => s.kind === "setup").map((s) => s.name);
    trade.entryModels = row.entryModels?.length ? [...row.entryModels] : row.entryModel ? [row.entryModel] : [];
    trade.timeframe = row.timeframe;
    trade.analysisTimeframes = [...(row.analysisTimeframes ?? [])];
    trade.confluences = [...(row.confluences ?? [])];
    trade.marketBias = row.marketBias;
  }
  if (allows(f, "thesis")) trade.thesis = row.thesis;
  if (f.entryReason) trade.entryReason = row.entryReason;
  if (f.exitReason) trade.exitReason = row.exitReason;
  if (f.psychology) {
    trade.emotionBefore = row.emotionBefore;
    trade.emotionDuring = row.emotionDuring;
    trade.emotionAfter = row.emotionAfter;
  }
  if (f.discipline) {
    trade.disciplineRating = row.disciplineRating;
    trade.planFollowed = row.planFollowed;
    trade.followedRules = row.followedRules;
  }
  if (f.executionRating) trade.executionRating = row.executionRating;
  if (f.mistakes) trade.mistakes = mistakeRows.map((m) => m.name);
  if (f.notes) {
    trade.notes = row.notes;
    trade.lesson = row.lesson;
  }

  return media ? { kind: "trade", title, trade, media } : { kind: "trade", title, trade };
}

async function tradeMedia(tradeId: string, kinds: string[], mediaUrl: (id: string) => string): Promise<SharedMedia[]> {
  const rows = await db()
    .select({
      mediaId: schema.tjTradeMedia.mediaId,
      kind: schema.tjTradeMedia.kind,
      caption: schema.tjTradeMedia.caption,
      alt: schema.media.alt,
      width: schema.media.width,
      height: schema.media.height,
    })
    .from(schema.tjTradeMedia)
    .innerJoin(schema.media, eq(schema.media.id, schema.tjTradeMedia.mediaId))
    .where(and(eq(schema.tjTradeMedia.tradeId, tradeId), eq(schema.media.status, "ready"), inArray(schema.tjTradeMedia.kind, kinds)))
    .orderBy(asc(schema.tjTradeMedia.position));
  return rows.map((m) => ({ url: mediaUrl(m.mediaId), alt: m.alt, caption: m.caption, kind: m.kind, width: m.width, height: m.height }));
}

/* -------------------------------- Reviews -------------------------------- */

function breakdownRow(row: BreakdownRow, money: boolean): SharedBreakdownRow {
  const out: SharedBreakdownRow = { key: row.key, label: row.label, trades: row.trades, wins: row.wins, losses: row.losses, breakevens: row.breakevens, winRate: row.winRate };
  if (money) {
    out.totalR = row.totalR;
    out.net = row.net.map((n) => ({ currency: n.currency, amount: n.amount }));
  }
  return out;
}

function rankedRow(row: RankedRow | null, money: boolean): SharedRankedRow | null {
  if (!row) return null;
  const out: SharedRankedRow = { key: row.key, label: row.label, trades: row.trades };
  if (money) {
    out.totalR = row.totalR;
    out.net = row.net.map((n) => ({ currency: n.currency, amount: n.amount }));
  }
  return out;
}

function reviewTradeRef(ref: TradeRef | null, money: boolean): SharedReviewTradeRef | null {
  if (!ref) return null;
  const out: SharedReviewTradeRef = { instrument: ref.instrument, tradeDate: ref.tradeDate };
  if (money) {
    out.r = ref.r;
    out.net = ref.net;
    out.currency = ref.currency;
  }
  return out;
}

/** Rebuilds a review report block by block (REVIEW_BLOCK_PERMISSION); money and R inside a granted block also need "pnl". */
export function projectReviewReport(report: ReviewReport, flags: PermissionFlags): SharedReviewReport {
  const f = normalizePermissions(report.kind === "weekly" ? "weekly_review" : "monthly_review", flags);
  const has = (block: ReviewBlock) => allows(f, REVIEW_BLOCK_PERMISSION[block]);
  const money = allows(f, "pnl");
  const o = report.overall;
  const p = report.performance;
  const e = report.execution;
  const out: SharedReviewReport = {
    kind: report.kind,
    scope: report.scope,
    period: { start: report.period.start, end: report.period.end, label: report.period.label },
    status: report.status,
    asOf: report.asOf,
    today: report.today,
    rankedBy: report.basis.by === "r" ? "total R" : `net P&L in ${report.basis.currency}`,
  };
  if (has("overall")) {
    out.overall = { trades: o.trades, wins: o.wins, losses: o.losses, breakevens: o.breakevens, winRate: o.winRate, rTrades: o.rTrades, tradingDays: o.tradingDays };
  }
  if (has("money")) {
    out.money = {
      totalR: o.totalR,
      averageR: o.averageR,
      averageWinR: p.averageWinR,
      averageLossR: p.averageLossR,
      pnl: o.pnl.map((x) => ({ currency: x.currency, trades: x.trades, net: x.net })),
      expectancy: o.expectancy.map((x) => ({ currency: x.currency, value: x.value })),
      profitFactor: o.profitFactor.map((x) => ({ currency: x.currency, value: x.value })),
      closedTradeDrawdown: o.closedTradeDrawdown.map((x) => ({ currency: x.currency, amount: x.amount })),
      converted: o.converted
        ? {
            currency: o.converted.currency,
            total: o.converted.total,
            method: o.converted.method,
            parts: o.converted.parts.map((x) => ({ currency: x.currency, rate: x.rate, asOf: x.asOf })),
          }
        : null,
      conversionMissing: [...o.conversionMissing],
    };
  }
  if (has("rChart")) {
    out.rChart =
      report.kind === "monthly" && report.monthly
        ? report.monthly.weeks.filter((w) => w.status !== "future").map((w) => ({ label: `W${w.index}`, r: w.r }))
        : report.days.map((d) => ({ label: d.date, r: d.r }));
  }
  if (has("performance")) {
    out.performance = {
      bestTrade: reviewTradeRef(p.bestTrade, money),
      worstTrade: reviewTradeRef(p.worstTrade, money),
      bestInstrument: rankedRow(p.bestInstrument, money),
      long: p.long ? breakdownRow(p.long, money) : null,
      short: p.short ? breakdownRow(p.short, money) : null,
    };
  }
  if (has("setups")) {
    out.setups = {
      setupMinSample: p.setupMinSample,
      bestSetup: rankedRow(p.bestSetup, money),
      worstSetup: rankedRow(p.worstSetup, money),
      rows: report.setups.map((r) => breakdownRow(r, money)),
    };
  }
  if (has("execution")) {
    out.execution = {
      ruleCompliance: { ...e.ruleCompliance },
      plan: { yes: e.plan.yes, partial: e.plan.partial, no: e.plan.no, unrecorded: e.plan.unrecorded, rate: e.plan.rate },
      executionRating: { ...e.executionRating },
      disciplineRating: { ...e.disciplineRating },
    };
  }
  if (has("mistakes")) {
    out.mistakes = {
      mistakes: e.mistakes.map((m) => ({ key: m.key, count: m.count })),
      tradesWithMistakes: e.tradesWithMistakes,
      recurring: e.recurring.map((m) => ({ key: m.key, count: m.count, reasons: [...m.reasons], weeks: [...m.weeks] })),
      byWeek: report.monthly
        ? { weeks: report.monthly.weeks.map((w) => w.index), rows: report.monthly.mistakeFrequency.map((r) => ({ key: r.key, total: r.total, perWeek: [...r.perWeek] })) }
        : null,
    };
  }
  if (has("sessions") && report.sessions && report.sessions.trades > 0) {
    out.sessions = { forexOnly: report.sessions.forexOnly, rows: report.sessions.rows.map((r) => breakdownRow(r, money)) };
  }
  if (has("instruments")) out.instruments = report.instruments.map((r) => breakdownRow(r, money));
  if (has("weeks") && report.monthly) {
    const m = report.monthly;
    out.weeks = {
      rows: m.weeks.map((w) => ({
        index: w.index,
        label: w.label,
        status: w.status,
        trades: w.trades,
        wins: w.wins,
        losses: w.losses,
        breakevens: w.breakevens,
        ...(money ? { r: w.r, net: w.net.map((n) => ({ currency: n.currency, amount: n.amount })) } : {}),
      })),
      ...(money
        ? { best: m.bestWeek?.label ?? null, worst: m.worstWeek?.label ?? null, trend: m.trend.map((t) => ({ label: t.label, r: t.r, cumulativeR: t.cumulativeR })) }
        : {}),
    };
  }
  return out;
}

export async function projectReview(reviewId: string, kind: "weekly" | "monthly", title: string, flags: PermissionFlags): Promise<ShareView | null> {
  const review = await getReview(reviewId);
  if (!review || review.kind !== kind) return null;
  const f = normalizePermissions(kind === "weekly" ? "weekly_review" : "monthly_review", flags);
  const scope: ReportScope = review.scope === "forex" || review.scope === "crypto" ? review.scope : "combined";
  // The same report, provisional/ended status included, that the owner sees on the review page.
  const { report } = await getReviewReport(kind, scope, review.periodStart);

  const sections = kind === "weekly" ? WEEKLY_REFLECTION_SECTIONS : MONTHLY_REFLECTION_SECTIONS;
  const reflection = sections
    .filter(([key]) => {
      const category = reflectionSectionPermission(kind, key);
      return !!category && allows(f, category);
    })
    .map(([key, label]) => ({ key, label, text: typeof review.reflection?.[key] === "string" ? review.reflection[key].trim() : "" }))
    .filter((s) => s.text.length > 0);

  return {
    kind: "review",
    title: title || review.title || report.period.label,
    reviewKind: kind,
    scope,
    report: projectReviewReport(report, f),
    completed: !!review.completedAt,
    reflection,
  };
}

/* -------------------------------- Reports -------------------------------- */

function groupRow(key: string, s: Summary, money: boolean): SharedGroupRow {
  const out: SharedGroupRow = { key, trades: s.trades, winRate: s.winRate };
  if (money) {
    out.net = s.net;
    out.totalR = s.totalR;
  }
  return out;
}

function tradeRef(ref: TradeRef | null, money: boolean): SharedTradeRef | null {
  if (!ref) return null;
  const out: SharedTradeRef = { instrument: ref.instrument, tradeDate: ref.tradeDate };
  if (money) {
    out.net = ref.net;
    out.currency = ref.currency;
    out.r = ref.r;
  }
  return out;
}

function ranked(r: Ranked, money: boolean): SharedRanked {
  if (!r) return null;
  return money ? { key: r.key, trades: r.trades, net: r.net, r: r.r } : { key: r.key, trades: r.trades };
}

/** A PeriodReport copied field by field from the granted categories; never trade ids, slugs or the per-account breakdown. */
export function projectPeriodReport(r: PeriodReport, flags: PermissionFlags): SharedPeriodReport {
  const f = normalizePermissions("report", flags);
  const money = f.pnl;
  const out: SharedPeriodReport = { from: r.from, to: r.to };
  if (f.stats) {
    const useR = r.rTrades === r.trades && r.trades > 0;
    out.trades = r.trades;
    out.wins = r.wins;
    out.losses = r.losses;
    out.breakevens = r.breakevens;
    out.winRate = r.winRate;
    out.tradingDays = r.tradingDays;
    out.rTrades = r.rTrades;
    out.ruleCompliance = r.ruleCompliance;
    out.mostCommonMistake = r.mostCommonMistake ? { key: r.mostCommonMistake.key, count: r.mostCommonMistake.count } : null;
    out.averageHoldMs = r.mainCurrency ? (r.byCurrency.find((c) => c.currency === r.mainCurrency)?.summary.averageHoldMs ?? null) : null;
    out.rankedBy = useR ? "R" : r.mainCurrency ? `P&L in ${r.mainCurrency}, the period's main currency` : "P&L";
    out.bestTrade = tradeRef(r.bestTrade, money);
    out.worstTrade = tradeRef(r.worstTrade, money);
    out.bestSetup = ranked(r.bestSetup, money);
    out.worstSetup = ranked(r.worstSetup, money);
    out.bestInstrument = ranked(r.bestInstrument, money);
    out.groups = [
      ...(r.long ? [groupRow("Long", r.long, money)] : []),
      ...(r.short ? [groupRow("Short", r.short, money)] : []),
      ...r.sessions.map((s) => groupRow(s.key, s.summary, money)),
    ];
  }
  if (money) {
    out.mainCurrency = r.mainCurrency;
    out.netR = r.netR;
    out.averageR = r.averageR;
    out.byCurrency = r.byCurrency.map(({ currency, summary: s }) => ({
      currency,
      summary: {
        net: s.net,
        trades: s.trades,
        profitFactor: s.profitFactor,
        expectancy: s.expectancy,
        averageWin: s.averageWin,
        averageLoss: s.averageLoss,
        maxDrawdown: s.maxDrawdown,
      },
    }));
  }
  return out;
}

export async function projectReport(params: Record<string, unknown>, title: string, flags: PermissionFlags): Promise<ShareView | null> {
  const parsed = reportParamsSchema.safeParse(params);
  if (!parsed.success) return null;
  const f = normalizePermissions("report", flags);
  const { scope, from, to } = parsed.data;
  const opts = await metricOptions();
  const facts = await loadTradeFacts({ ...scopeFilter(scope), from, to });
  const report = periodReport(facts, from, to, opts);
  const view: ShareView = { kind: "report", title, scope, from, to, report: projectPeriodReport(report, f) };
  if (f.equity && !f.pnl) {
    // P&L not shared: the curve is cumulative R, never money, so the dollar figures stay private.
    const rTrades = sortByClose(facts.filter((t) => isEligible(t) && typeof t.r === "number"));
    let cumulative = 0;
    const points = rTrades.map((t, i) => {
      cumulative += t.r as number;
      return { at: new Date(closeTime(t)).toISOString(), tradeId: String(i + 1), net: t.r as number, cumulative: Math.round(cumulative * 100) / 100 };
    });
    view.curves = points.length ? [{ currency: "R", points }] : [];
  } else if (f.equity) {
    view.curves = [...byCurrency(facts)]
      .map(([currency, list]) => ({
        currency,
        // Sequence numbers instead of trade ids.
        points: equityCurve(list).map((p, i) => ({ at: p.at, tradeId: String(i + 1), net: p.net, cumulative: p.cumulative })),
      }))
      .filter((c) => c.points.length > 0)
      .sort((a, b) => b.points.length - a.points.length);
  }
  return view;
}

/* -------------------------------- Dispatch -------------------------------- */

/** Projects one resource with the given flags. Used for guests (loadShareView) and for the owner's preview. */
export async function projectShare(target: ProjectionTarget, flags: PermissionFlags): Promise<ShareView | null> {
  switch (target.resourceType) {
    case "trade":
      return target.resourceId ? projectTrade(target.resourceId, target.title, flags, target.mediaUrl) : null;
    case "weekly_review":
      return target.resourceId ? projectReview(target.resourceId, "weekly", target.title, flags) : null;
    case "monthly_review":
      return target.resourceId ? projectReview(target.resourceId, "monthly", target.title, flags) : null;
    case "report":
      return projectReport(target.params, target.title, flags);
    default:
      return null;
  }
}

/** The guest view for a share: exactly its one resource with its granted categories, or null when the resource no longer exists. */
export async function loadShareView(share: ShareRecord): Promise<ShareView | null> {
  return projectShare(
    { resourceType: share.resourceType, resourceId: share.resourceId, params: share.params, title: share.title, mediaUrl: (id) => shareMediaPath(share.publicId, id) },
    shareFlags(share),
  );
}

/**
 * The media row a share may serve, or null. Only screenshots attached to the
 * shared (not deleted) trade, only of a kind the share grants, only once
 * processed. Daily-journal and review images are never shared.
 */
export async function shareMediaRow(share: ShareRecord, mediaId: string): Promise<{ storageKey: string; mimeType: string } | null> {
  if (share.resourceType !== "trade" || !share.resourceId) return null;
  const kinds = allowedMediaKinds(shareFlags(share));
  if (!kinds.length) return null;
  const [row] = await db()
    .select({ storageKey: schema.media.storageKey, mimeType: schema.media.mimeType })
    .from(schema.tjTradeMedia)
    .innerJoin(schema.media, eq(schema.media.id, schema.tjTradeMedia.mediaId))
    .innerJoin(schema.tjTrades, eq(schema.tjTrades.id, schema.tjTradeMedia.tradeId))
    .where(
      and(
        eq(schema.tjTradeMedia.tradeId, share.resourceId),
        eq(schema.tjTradeMedia.mediaId, mediaId),
        eq(schema.media.status, "ready"),
        inArray(schema.tjTradeMedia.kind, kinds),
        isNull(schema.tjTrades.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}
