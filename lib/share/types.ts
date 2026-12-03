/**
 * Client-safe types for guest shares: what the owner's share UI receives and
 * what a guest view renders. Projections (./projections.ts) build the view
 * types on the server from an explicit allow-list of fields.
 */

import type { CurrencyAmount, PeriodStatus } from "../journal/reports";
import type { PermissionFlags } from "./permissions";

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
  /** The flags the share grants (legacy shares: derived from includeNotes/includeMedia). */
  permissions: PermissionFlags;
  /** "Performance only", "Full breakdown" or "Custom: …". */
  permissionSummary: string;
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
/*
 * Every field below that belongs to a permission category is optional: the
 * projection (lib/share/projections.ts) copies it only when the share grants
 * that category, so an excluded field is absent from the object, not null.
 */

export type SharedMedia = { url: string; alt: string; caption: string; kind: string; width: number | null; height: number | null };

export type SharedTrade = {
  assetClass: "forex" | "crypto";
  /* execution */
  instrument?: string;
  direction?: "long" | "short";
  status?: string;
  /** Neutral label such as "Evaluation account"; never a nickname, firm or number. */
  accountLabel?: string;
  tradeDate?: string;
  openedAt?: string;
  closedAt?: string | null;
  session?: string | null;
  /* prices */
  entryPrice?: number;
  exitPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  /* size */
  quantity?: number;
  /** "lots", "BTC", "contracts" … */
  quantityLabel?: string;
  /** Notional at entry in the quote currency (computed on the server; no price is exposed). */
  notional?: { amount: number; currency: string } | null;
  leverage?: number | null;
  /** How the size was typed (display only; `quantity` is the real size). */
  sizeInput?: { unit: "quote" | "base" | "risk"; amount: number; currency: string; price: number } | null;
  /* risk and R */
  initialRisk?: number | null;
  riskPct?: number | null;
  plannedRr?: number | null;
  realizedR?: number | null;
  /* P&L */
  grossPnl?: number | null;
  commission?: number;
  financing?: number;
  otherCosts?: number;
  netPnl?: number | null;
  pips?: number | null;
  /** The trade's currency: present with P&L or risk. */
  currency?: string;
  /* strategy and setup */
  strategies?: string[];
  setups?: string[];
  entryModels?: string[];
  timeframe?: string;
  analysisTimeframes?: string[];
  confluences?: string[];
  marketBias?: string;
  thesis?: string;
  /* writing */
  entryReason?: string;
  exitReason?: string;
  /* psychology */
  emotionBefore?: string;
  emotionDuring?: string;
  emotionAfter?: string;
  /* discipline */
  disciplineRating?: number | null;
  planFollowed?: string | null;
  followedRules?: boolean | null;
  executionRating?: number | null;
  mistakes?: string[];
  notes?: string;
  lesson?: string;
};

/* --------------------------------- Reviews -------------------------------- */

export type SharedBreakdownRow = {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number | null;
  /** With P&L and R only. */
  totalR?: number | null;
  net?: CurrencyAmount[];
};

export type SharedRankedRow = { key: string; label: string; trades: number; totalR?: number | null; net?: CurrencyAmount[] };

export type SharedReviewTradeRef = { instrument: string; tradeDate: string; r?: number | null; net?: number; currency?: string };

/** A review report rebuilt block by block from the granted categories (lib/share/permissions.ts REVIEW_BLOCK_PERMISSION). */
export type SharedReviewReport = {
  kind: "weekly" | "monthly";
  scope: ReportScope;
  period: { start: string; end: string; label: string };
  status: PeriodStatus;
  asOf: string | null;
  today: string;
  /** "total R" or "net P&L in USD": what best/worst rankings are scored by. */
  rankedBy: string;
  overall?: { trades: number; wins: number; losses: number; breakevens: number; winRate: number | null; rTrades: number; tradingDays: number };
  money?: {
    totalR: number | null;
    averageR: number | null;
    averageWinR: number | null;
    averageLossR: number | null;
    pnl: { currency: string; trades: number; net: number }[];
    expectancy: { currency: string; value: number | null }[];
    profitFactor: { currency: string; value: number | null }[];
    closedTradeDrawdown: CurrencyAmount[];
    converted: { currency: string; total: number; method: string; parts: { currency: string; rate: number; asOf: string | null }[] } | null;
    conversionMissing: string[];
  };
  /** R per trading day (weekly) or per week (monthly). */
  rChart?: { label: string; r: number | null }[];
  performance?: { bestTrade: SharedReviewTradeRef | null; worstTrade: SharedReviewTradeRef | null; bestInstrument: SharedRankedRow | null; long: SharedBreakdownRow | null; short: SharedBreakdownRow | null };
  setups?: { setupMinSample: number; bestSetup: SharedRankedRow | null; worstSetup: SharedRankedRow | null; rows: SharedBreakdownRow[] };
  execution?: {
    ruleCompliance: { rate: number | null; followed: number; recorded: number };
    plan: { yes: number; partial: number; no: number; unrecorded: number; rate: number | null };
    executionRating: { average: number | null; rated: number };
    disciplineRating: { average: number | null; rated: number };
  };
  mistakes?: {
    mistakes: { key: string; count: number }[];
    tradesWithMistakes: number;
    recurring: { key: string; count: number; reasons: ("repeated" | "consecutive_weeks")[]; weeks: string[] }[];
    /** Monthly only. */
    byWeek: { weeks: number[]; rows: { key: string; total: number; perWeek: number[] }[] } | null;
  };
  sessions?: { forexOnly: boolean; rows: SharedBreakdownRow[] };
  instruments?: SharedBreakdownRow[];
  weeks?: {
    rows: { index: number; label: string; status: PeriodStatus; trades: number; wins: number; losses: number; breakevens: number; r?: number | null; net?: CurrencyAmount[] }[];
    /** With P&L and R only (weeks are ranked by R). */
    best?: string | null;
    worst?: string | null;
    trend?: { label: string; r: number | null; cumulativeR: number }[];
  };
};

/* --------------------------------- Reports -------------------------------- */

export type SharedTradeRef = { instrument: string; tradeDate: string; net?: number; currency?: string; r?: number | null };
export type SharedRanked = { key: string; trades: number; net?: number; r?: number | null } | null;
export type SharedMoneySummary = {
  net: number;
  trades: number;
  profitFactor: number | null;
  expectancy: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  /** Closed-trade drawdown. */
  maxDrawdown: number;
};
export type SharedGroupRow = { key: string; trades: number; winRate: number | null; net?: number; totalR?: number | null };

/** A PeriodReport rebuilt from the granted categories, without trade ids, slugs or account groupings. */
export type SharedPeriodReport = {
  from: string;
  to: string;
  /* statistics */
  trades?: number;
  wins?: number;
  losses?: number;
  breakevens?: number;
  winRate?: number | null;
  tradingDays?: number;
  rTrades?: number;
  ruleCompliance?: number | null;
  mostCommonMistake?: { key: string; count: number } | null;
  averageHoldMs?: number | null;
  rankedBy?: string;
  bestTrade?: SharedTradeRef | null;
  worstTrade?: SharedTradeRef | null;
  bestSetup?: SharedRanked;
  worstSetup?: SharedRanked;
  bestInstrument?: SharedRanked;
  /** Long, short and sessions (money in the main currency, with P&L only). */
  groups?: SharedGroupRow[];
  /* P&L and R */
  mainCurrency?: string | null;
  netR?: number | null;
  averageR?: number | null;
  byCurrency?: { currency: string; summary: SharedMoneySummary }[];
};

export type SharedCurvePoint = { at: string; tradeId: string; net: number; cumulative: number };

export type ShareView =
  | { kind: "trade"; title: string; trade: SharedTrade; media?: SharedMedia[] }
  | {
      kind: "review";
      title: string;
      reviewKind: "weekly" | "monthly";
      scope: ReportScope;
      report: SharedReviewReport;
      completed: boolean;
      /** Only the sections whose category is granted. */
      reflection: { key: string; label: string; text: string }[];
    }
  | {
      kind: "report";
      title: string;
      scope: ReportScope;
      from: string;
      to: string;
      report: SharedPeriodReport;
      /** Equity curve only: one per currency (money is never mixed); tradeId is a sequence number, not an id. */
      curves?: { currency: string; points: SharedCurvePoint[] }[];
    };
