import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../journal/constants";
import { ACCOUNT_KIND_LABELS, MONTHLY_REFLECTION_SECTIONS, WEEKLY_REFLECTION_SECTIONS } from "../journal/constants";
import { byCurrency, equityCurve, type MetricOptions } from "../journal/calc/metrics";
import { periodReport, type PeriodReport, type ReviewReport, type TradeRef } from "../journal/reports";
import { getReview, getReviewReport } from "../journal/server/reviews";
import { loadJournalSettings } from "../journal/server/common";
import { loadTradeFacts } from "../journal/server/facts";
import { shareMediaPath } from "./codes";
import { reportParamsSchema, type ShareRecord } from "./service";
import type { ReportScope, SharedMedia, SharedPeriodReport, SharedTrade, SharedTradeNotes, SharedTradeRef, ShareView } from "./types";

/**
 * Guest projections: the only way share data leaves the server. Each one
 * selects an explicit allow-list of columns, so a column added to a table
 * later is not shared by accident.
 *
 * Never included: private notes, account nickname/number (externalRef)/
 * notes/balances/size, firm, phase, transactions, receipts, other trades
 * (best/worst trade references keep no id or slug), account groupings, and
 * any media not attached to the shared trade.
 */

async function metricOptions(): Promise<MetricOptions> {
  const settings = await loadJournalSettings();
  return { breakevenR: settings.breakevenR, breakevenAmount: settings.breakevenAmount };
}

function scopeFilter(scope: ReportScope): { assetClass?: AssetClass } {
  return scope === "combined" ? {} : { assetClass: scope };
}

function sharedRef(ref: TradeRef | null): SharedTradeRef | null {
  return ref ? { instrument: ref.instrument, net: ref.net, currency: ref.currency, r: ref.r, tradeDate: ref.tradeDate } : null;
}

/** Copies a PeriodReport field by field, leaving out trade ids/slugs and the per-account breakdown. */
export function sanitizeReport(r: PeriodReport): SharedPeriodReport {
  return {
    from: r.from,
    to: r.to,
    mainCurrency: r.mainCurrency,
    byCurrency: r.byCurrency.map((c) => ({ currency: c.currency, summary: { ...c.summary } })),
    rTrades: r.rTrades,
    netR: r.netR,
    averageR: r.averageR,
    trades: r.trades,
    wins: r.wins,
    losses: r.losses,
    breakevens: r.breakevens,
    winRate: r.winRate,
    tradingDays: r.tradingDays,
    bestTrade: sharedRef(r.bestTrade),
    worstTrade: sharedRef(r.worstTrade),
    bestSetup: r.bestSetup ? { key: r.bestSetup.key, net: r.bestSetup.net, r: r.bestSetup.r, trades: r.bestSetup.trades } : null,
    worstSetup: r.worstSetup ? { key: r.worstSetup.key, net: r.worstSetup.net, r: r.worstSetup.r, trades: r.worstSetup.trades } : null,
    bestInstrument: r.bestInstrument ? { key: r.bestInstrument.key, net: r.bestInstrument.net, r: r.bestInstrument.r, trades: r.bestInstrument.trades } : null,
    mostCommonMistake: r.mostCommonMistake ? { ...r.mostCommonMistake } : null,
    ruleCompliance: r.ruleCompliance,
    maxDrawdown: r.maxDrawdown,
    long: r.long ? { ...r.long } : null,
    short: r.short ? { ...r.short } : null,
    sessions: r.sessions.map((s) => ({ key: s.key, summary: { ...s.summary } })),
  };
}

/* --------------------------------- Trade --------------------------------- */

export async function projectTrade(tradeId: string, opts: { publicId: string; title: string; includeNotes: boolean; includeMedia: boolean }): Promise<ShareView | null> {
  const t = schema.tjTrades;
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
      quantityUnit: schema.tjInstruments.quantityUnit,
      baseAsset: schema.tjInstruments.baseAsset,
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
      instrument: schema.tjInstruments.symbol,
      accountKind: schema.tjAccounts.accountKind,
      pips: schema.tjForexDetails.pips,
      leverage: schema.tjCryptoDetails.leverage,
    })
    .from(t)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .leftJoin(schema.tjForexDetails, eq(schema.tjForexDetails.tradeId, t.id))
    .leftJoin(schema.tjCryptoDetails, eq(schema.tjCryptoDetails.tradeId, t.id))
    .where(eq(t.id, tradeId))
    .limit(1);
  if (!row) return null;

  const [strategyRows, tagRows, media] = await Promise.all([
    db()
      .select({ name: schema.tjStrategies.name, kind: schema.tjStrategies.kind })
      .from(schema.tjTradeStrategies)
      .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
      .where(eq(schema.tjTradeStrategies.tradeId, row.id)),
    opts.includeNotes
      ? db()
          .select({ name: schema.tjTags.name, kind: schema.tjTags.kind })
          .from(schema.tjTradeTags)
          .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
          .where(eq(schema.tjTradeTags.tradeId, row.id))
      : Promise.resolve([]),
    opts.includeMedia ? tradeMedia(row.id, opts.publicId) : Promise.resolve([]),
  ]);

  const kindLabel = ACCOUNT_KIND_LABELS[row.accountKind as keyof typeof ACCOUNT_KIND_LABELS];
  const trade: SharedTrade = {
    assetClass: row.assetClass,
    instrument: row.instrument,
    direction: row.direction,
    status: row.status,
    accountLabel: kindLabel ? `${kindLabel} account` : "Trading account",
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
    pips: row.pips ?? null,
    leverage: row.leverage ?? null,
    session: row.session,
    timeframe: row.timeframe,
    marketBias: row.marketBias,
    entryModel: row.entryModel,
    // Trade context is not a note: shared whenever the trade is (private notes never are).
    entryModels: [...(row.entryModels ?? [])],
    analysisTimeframes: [...(row.analysisTimeframes ?? [])],
    confluences: [...(row.confluences ?? [])],
    sizeInput: row.sizeInput ? { unit: row.sizeInput.unit, amount: row.sizeInput.amount, currency: row.sizeInput.currency, price: row.sizeInput.price } : null,
    quantityUnit: row.quantityUnit,
    baseAsset: row.baseAsset,
    strategies: strategyRows.filter((s) => s.kind !== "setup").map((s) => s.name),
    setups: strategyRows.filter((s) => s.kind === "setup").map((s) => s.name),
    planFollowed: row.planFollowed,
    followedRules: row.followedRules,
    executionRating: row.executionRating,
    disciplineRating: row.disciplineRating,
    emotionBefore: row.emotionBefore,
    emotionDuring: row.emotionDuring,
    emotionAfter: row.emotionAfter,
  };

  const notes: SharedTradeNotes | null = opts.includeNotes
    ? {
        thesis: row.thesis,
        entryReason: row.entryReason,
        exitReason: row.exitReason,
        notes: row.notes,
        lesson: row.lesson,
        mistakes: tagRows.filter((tg) => tg.kind === "mistake").map((tg) => tg.name),
      }
    : null;

  return { kind: "trade", title: opts.title, trade, notes, media };
}

async function tradeMedia(tradeId: string, publicId: string): Promise<SharedMedia[]> {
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
    .where(and(eq(schema.tjTradeMedia.tradeId, tradeId), eq(schema.media.status, "ready")))
    .orderBy(asc(schema.tjTradeMedia.position));
  return rows.map((m) => ({
    url: shareMediaPath(publicId, m.mediaId),
    alt: m.alt,
    caption: m.caption,
    kind: m.kind,
    width: m.width,
    height: m.height,
  }));
}

/* -------------------------------- Reviews -------------------------------- */

/** Strips the trade references in a review report down to what a guest may see (no id, slug or division link). */
export function sanitizeReviewReport(report: ReviewReport): ReviewReport {
  const strip = (t: ReviewReport["performance"]["bestTrade"]) =>
    t ? { id: "", instrument: t.instrument, net: t.net, currency: t.currency, r: t.r, tradeDate: t.tradeDate } : null;
  // A JSON round trip drops anything non-serialisable and gives the guest view its own copy.
  const copy = JSON.parse(JSON.stringify(report)) as ReviewReport;
  copy.performance.bestTrade = strip(report.performance.bestTrade);
  copy.performance.worstTrade = strip(report.performance.worstTrade);
  return copy;
}

export async function projectReview(reviewId: string, kind: "weekly" | "monthly", title: string): Promise<ShareView | null> {
  const review = await getReview(reviewId);
  if (!review || review.kind !== kind) return null;
  const scope: ReportScope = review.scope === "forex" || review.scope === "crypto" ? review.scope : "combined";
  // The same report, provisional/ended status included, that the owner sees on the review page.
  const { report } = await getReviewReport(kind, scope, review.periodStart);

  const sections = kind === "weekly" ? WEEKLY_REFLECTION_SECTIONS : MONTHLY_REFLECTION_SECTIONS;
  const reflection = sections
    .map(([key, label]) => ({ key, label, text: typeof review.reflection?.[key] === "string" ? review.reflection[key].trim() : "" }))
    .filter((s) => s.text.length > 0);

  return {
    kind: "review",
    title: title || review.title || report.period.label,
    reviewKind: kind,
    scope,
    report: sanitizeReviewReport(report),
    completed: !!review.completedAt,
    reflection,
  };
}

/* -------------------------------- Reports -------------------------------- */

export async function projectReport(params: Record<string, unknown>, title: string): Promise<ShareView | null> {
  const parsed = reportParamsSchema.safeParse(params);
  if (!parsed.success) return null;
  const { scope, from, to } = parsed.data;
  const opts = await metricOptions();
  const facts = await loadTradeFacts({ ...scopeFilter(scope), from, to });
  const report = periodReport(facts, from, to, opts);
  const curves = [...byCurrency(facts)]
    .map(([currency, list]) => ({
      currency,
      // Sequence numbers instead of trade ids.
      points: equityCurve(list).map((p, i) => ({ at: p.at, tradeId: String(i + 1), net: p.net, cumulative: p.cumulative })),
    }))
    .filter((c) => c.points.length > 0)
    .sort((a, b) => b.points.length - a.points.length);
  return { kind: "report", title, scope, from, to, report: sanitizeReport(report), curves };
}

/* -------------------------------- Dispatch -------------------------------- */

/** The guest view for a share: exactly its one resource, or null when that resource no longer exists. */
export async function loadShareView(share: ShareRecord): Promise<ShareView | null> {
  switch (share.resourceType) {
    case "trade":
      return share.resourceId
        ? projectTrade(share.resourceId, { publicId: share.publicId, title: share.title, includeNotes: share.includeNotes, includeMedia: share.includeMedia })
        : null;
    case "weekly_review":
      return share.resourceId ? projectReview(share.resourceId, "weekly", share.title) : null;
    case "monthly_review":
      return share.resourceId ? projectReview(share.resourceId, "monthly", share.title) : null;
    case "report":
      return projectReport(share.params, share.title);
    default:
      return null;
  }
}

/**
 * The media row a share may serve, or null. Only screenshots attached to the
 * shared trade, only when the share includes media, only once processed.
 * Daily-journal and review images are never shared.
 */
export async function shareMediaRow(share: ShareRecord, mediaId: string): Promise<{ storageKey: string; mimeType: string } | null> {
  if (share.resourceType !== "trade" || !share.resourceId || !share.includeMedia) return null;
  const [row] = await db()
    .select({ storageKey: schema.media.storageKey, mimeType: schema.media.mimeType })
    .from(schema.tjTradeMedia)
    .innerJoin(schema.media, eq(schema.media.id, schema.tjTradeMedia.mediaId))
    .where(and(eq(schema.tjTradeMedia.tradeId, share.resourceId), eq(schema.tjTradeMedia.mediaId, mediaId), eq(schema.media.status, "ready")))
    .limit(1);
  return row ?? null;
}
