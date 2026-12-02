/**
 * Client-safe types for guest shares: what the owner's share UI receives and
 * what a guest view renders. Projections (./projections.ts) build the view
 * types on the server from an explicit allow-list of fields.
 */

import type { Summary } from "../journal/calc/metrics";
import type { ReviewReport } from "../journal/reports";

export type ShareResourceType = "trade" | "weekly_review" | "monthly_review" | "report";
export type ReportScope = "forex" | "crypto" | "combined";
export type ShareStatus = "active" | "expired" | "revoked";

export const SHARE_RESOURCE_LABELS: Record<ShareResourceType, string> = {
  trade: "Trade",
  weekly_review: "Weekly review",
  monthly_review: "Monthly review",
  report: "Report",
};

export const REPORT_SCOPE_LABELS: Record<ReportScope, string> = { forex: "Forex", crypto: "Crypto", combined: "Forex and Crypto" };

/** One row of the owner's share list. Never carries the code or its hash. */
export type ShareListItem = {
  id: string;
  publicId: string;
  path: string;
  resourceType: ShareResourceType;
  resourceLabel: string;
  title: string;
  includeNotes: boolean;
  includeMedia: boolean;
  status: ShareStatus;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  lastAccessedAt: string | null;
  accessCount: number;
};

/** Returned once, right after creation: the only time the code is shown. */
export type CreatedShare = { id: string; publicId: string; path: string; code: string; title: string };

export type ShareTradeOption = { id: string; label: string; tradeDate: string; assetClass: "forex" | "crypto" };
export type ShareReviewOption = { id: string; kind: "weekly" | "monthly"; label: string };
export type ShareResourceOptions = { trades: ShareTradeOption[]; reviews: ShareReviewOption[] };

/* ------------------------------- Guest views ------------------------------ */

export type SharedMedia = { url: string; alt: string; caption: string; kind: string; width: number | null; height: number | null };

export type SharedTrade = {
  assetClass: "forex" | "crypto";
  instrument: string;
  direction: "long" | "short";
  status: string;
  /** Neutral label such as "Evaluation account"; never a nickname, firm or number. */
  accountLabel: string;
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
  /** Every entry model, context timeframe and confluence on the trade (optional for older readers). */
  entryModels?: string[];
  analysisTimeframes?: string[];
  confluences?: string[];
  /** How the size was typed (display only; `quantity` is the real size). */
  sizeInput?: { unit: "quote" | "base" | "risk"; amount: number; currency: string; price: number } | null;
  /** The instrument's unit and base asset, to show "0.01 BTC". */
  quantityUnit?: string;
  baseAsset?: string;
  strategies: string[];
  setups: string[];
  planFollowed: string | null;
  followedRules: boolean | null;
  executionRating: number | null;
  disciplineRating: number | null;
  emotionBefore: string;
  emotionDuring: string;
  emotionAfter: string;
};

/** Present only when the share includes notes. Never contains private notes. */
export type SharedTradeNotes = {
  thesis: string;
  entryReason: string;
  exitReason: string;
  notes: string;
  lesson: string;
  mistakes: string[];
};

export type SharedTradeRef = { instrument: string; net: number; currency: string; r: number | null; tradeDate: string };
export type SharedRanked = { key: string; net: number; r: number | null; trades: number } | null;

/** A PeriodReport without trade ids, slugs or account groupings. */
export type SharedPeriodReport = {
  from: string;
  to: string;
  mainCurrency: string | null;
  byCurrency: { currency: string; summary: Summary }[];
  rTrades: number;
  netR: number | null;
  averageR: number | null;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number | null;
  tradingDays: number;
  bestTrade: SharedTradeRef | null;
  worstTrade: SharedTradeRef | null;
  bestSetup: SharedRanked;
  worstSetup: SharedRanked;
  bestInstrument: SharedRanked;
  mostCommonMistake: { key: string; count: number } | null;
  ruleCompliance: number | null;
  /** Closed-trade drawdown in the main currency. */
  maxDrawdown: number | null;
  long: Summary | null;
  short: Summary | null;
  sessions: { key: string; summary: Summary }[];
};

export type SharedCurvePoint = { at: string; tradeId: string; net: number; cumulative: number };

export type ShareView =
  | { kind: "trade"; title: string; trade: SharedTrade; notes: SharedTradeNotes | null; media: SharedMedia[] }
  | {
      kind: "review";
      title: string;
      reviewKind: "weekly" | "monthly";
      scope: ReportScope;
      /** The owner's own review report (lib/journal/server/reviews.ts getReviewReport), with trade ids and slugs removed. */
      report: ReviewReport;
      completed: boolean;
      reflection: { key: string; label: string; text: string }[];
    }
  | {
      kind: "report";
      title: string;
      scope: ReportScope;
      from: string;
      to: string;
      report: SharedPeriodReport;
      /** One curve per currency (money is never mixed); tradeId is a sequence number, not an id. */
      curves: { currency: string; points: SharedCurvePoint[] }[];
    };
