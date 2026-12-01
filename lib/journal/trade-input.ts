/**
 * Zod schemas for a trade, shared by the client forms (forex + crypto) and
 * the Server Actions in lib/journal/actions/trades.ts. Client-safe: no
 * server imports. Numbers sent by a client are never trusted for derived
 * figures — the server recomputes everything from these raw inputs.
 */

import { z } from "zod";
import {
  DIRECTIONS,
  FOREX_SESSIONS,
  MEDIA_KINDS,
  PLAN_FOLLOWED,
  TIMEFRAMES,
  TRADE_STATUSES,
} from "./constants";

const id = z.uuid();
const optionalId = z.uuid().nullable().optional();
const isoDateTime = z.string().trim().min(1, "Enter a date and time.");
const money = z.number().finite();
const positiveMoney = z.number().finite().positive();
const nullableNumber = z.number().finite().nullable().optional();
const trimmed = (max: number) => z.string().trim().max(max).default("");

export const fillInputSchema = z.object({
  side: z.enum(["entry", "exit"]),
  executedAt: isoDateTime,
  price: positiveMoney,
  quantity: positiveMoney,
  fee: money.default(0),
  note: trimmed(300),
});
export type FillInput = z.infer<typeof fillInputSchema>;

export const tradeMediaInputSchema = z.object({
  mediaId: id,
  kind: z.enum(MEDIA_KINDS).default("other"),
  caption: trimmed(200),
  position: z.number().int().min(0).default(0),
});
export type TradeMediaInput = z.infer<typeof tradeMediaInputSchema>;

/** Fields common to every trade, regardless of asset class. */
const tradeBaseSchema = z.object({
  accountId: id,
  phaseId: optionalId,
  direction: z.enum(DIRECTIONS),
  status: z.enum(TRADE_STATUSES).default("closed"),
  tradeDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  openedAt: isoDateTime,
  closedAt: isoDateTime.nullable().optional(),

  entryPrice: positiveMoney,
  exitPrice: z.number().finite().positive().nullable().optional(),
  stopLoss: z.number().finite().positive().nullable().optional(),
  takeProfit: z.number().finite().positive().nullable().optional(),
  quantity: positiveMoney,

  riskBasis: z.enum(["stop_loss", "manual"]).default("stop_loss"),
  manualRisk: nullableNumber,
  balanceAtEntry: nullableNumber,

  commission: money.default(0),
  otherCosts: money.default(0),
  /** manual = broker gross (before costs); manual_net = broker final P&L (after costs). */
  pnlSource: z.enum(["calculated", "manual", "manual_net"]).default("calculated"),
  manualGross: nullableNumber,

  timeframe: z.enum([...TIMEFRAMES, ""]).default(""),
  marketBias: trimmed(60),
  entryModel: trimmed(80),

  strategyIds: z.array(id).max(20).default([]),
  planFollowed: z.enum(PLAN_FOLLOWED).nullable().optional(),
  followedRules: z.boolean().nullable().optional(),
  emotionBefore: trimmed(40),
  emotionDuring: trimmed(40),
  emotionAfter: trimmed(40),
  executionRating: z.number().int().min(1).max(5).nullable().optional(),
  disciplineRating: z.number().int().min(1).max(5).nullable().optional(),
  mistakeTagIds: z.array(id).max(20).default([]),

  /** The trade idea in one or two sentences. */
  thesis: trimmed(1000),
  entryReason: trimmed(2000),
  exitReason: trimmed(2000),
  notes: trimmed(5000),
  lesson: trimmed(2000),
  privateNotes: trimmed(5000),

  mae: nullableNumber,
  mfe: nullableNumber,

  media: z.array(tradeMediaInputSchema).max(30).default([]),
  fills: z.array(fillInputSchema).max(100).default([]),
});

export const forexTradeInputSchema = tradeBaseSchema.extend({
  /**
   * The Forex pair (an active tj_instruments row with asset_class "forex").
   * Omitted only by legacy callers: the seeded EURUSD pair is used then.
   */
  instrumentId: optionalId,
  session: z.enum(FOREX_SESSIONS).or(z.literal("auto")).nullable().default("auto"),
  swap: money.default(0),
  /** Quote → account currency, needed only when the account is in neither the pair's base nor its quote currency. */
  quoteToAccountRate: z.number().finite().positive().nullable().optional(),
});
export type ForexTradeInput = z.infer<typeof forexTradeInputSchema>;

export const cryptoTradeInputSchema = tradeBaseSchema.extend({
  instrumentId: id,
  contractSize: z.number().finite().positive().nullable().optional(),
  leverage: z.number().finite().positive().nullable().optional(),
  liquidationPrice: z.number().finite().positive().nullable().optional(),
  fees: nullableNumber,
  makerFees: nullableNumber,
  takerFees: nullableNumber,
  entryLiquidity: z.enum(["maker", "taker"]).default("taker"),
  exitLiquidity: z.enum(["maker", "taker"]).default("taker"),
  funding: money.default(0),
  settlementToAccountRate: z.number().finite().positive().nullable().optional(),
});
export type CryptoTradeInput = z.infer<typeof cryptoTradeInputSchema>;

/** Shared cross-field checks (close time, exit requirement). Run after the asset-specific parse. */
export function checkTradeTimes(input: { status: string; openedAt: string; closedAt?: string | null; exitPrice?: number | null; pnlSource: string; manualGross?: number | null }) {
  const issues: { field: string; message: string }[] = [];
  const opened = new Date(input.openedAt).getTime();
  if (!Number.isFinite(opened)) issues.push({ field: "openedAt", message: "Enter a valid open date and time." });
  if (input.status === "closed") {
    const hasExit = typeof input.exitPrice === "number" && input.exitPrice > 0;
    const hasManual = (input.pnlSource === "manual" || input.pnlSource === "manual_net") && typeof input.manualGross === "number";
    if (!hasExit && !hasManual) {
      issues.push({ field: "exitPrice", message: "A closed trade needs an exit price, or use the broker's P&L." });
    }
    if (input.closedAt) {
      const closed = new Date(input.closedAt).getTime();
      if (Number.isFinite(closed) && Number.isFinite(opened) && closed < opened) {
        issues.push({ field: "closedAt", message: "The close time can't be before the open time." });
      }
    } else {
      issues.push({ field: "closedAt", message: "Enter the close time." });
    }
  }
  if (input.status === "open" && input.exitPrice) {
    issues.push({ field: "exitPrice", message: "An open trade has no exit price yet." });
  }
  return issues;
}
