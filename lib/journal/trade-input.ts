/**
 * Zod schemas for a trade, shared by the client forms (forex + crypto) and
 * the Server Actions in lib/journal/actions/trades.ts. Client-safe: no
 * server imports. Numbers sent by a client are never trusted for derived
 * figures — the server recomputes everything from these raw inputs.
 */

import { z } from "zod";
import { normalizeCurrency } from "./account-validation";
import {
  DIRECTIONS,
  FOREX_SESSIONS,
  MEDIA_KINDS,
  PLAN_FOLLOWED,
  TIMEFRAMES,
  TRADE_STATUSES,
} from "./constants";

/*
 * Every message names the field and what is expected, in plain words: a server
 * rejection lands under its field (or in the summary next to Save) as is.
 */
const id = (what: string) => z.uuid({ error: what });
const optionalId = (what: string) => z.uuid({ error: what }).nullable().optional();
const isoDateTime = (what: string) => z.string({ error: `Enter ${what} as a date and time.` }).trim().min(1, { error: `Enter ${what} as a date and time.` });
const anyNumber = (label: string, example: string) => z.number({ error: `The ${label} must be a number, e.g. ${example}.` }).finite({ error: `The ${label} must be a number, e.g. ${example}.` });
/** A cost: 0 or more. */
const cost = (label: string) => anyNumber(label, "7.50").min(0, { error: `The ${label} can't be negative: enter it as a positive cost, e.g. 7.50.` });
const positive = (label: string, example: string) => anyNumber(label, example).positive({ error: `The ${label} must be greater than 0, e.g. ${example}.` });
const nullableNumber = (label: string, example: string) => anyNumber(label, example).nullable().optional();
const nullablePositive = (label: string, example: string) => positive(label, example).nullable().optional();
const nonNegative = (label: string, example: string) => anyNumber(label, example).min(0, { error: `The ${label} can't be negative, e.g. ${example}.` }).nullable().optional();
const trimmed = (max: number, label: string) => z.string({ error: `The ${label} must be text.` }).trim().max(max, { error: `Keep the ${label} under ${max} characters.` }).default("");
const rating = (label: string) => z.number({ error: `The ${label} rating must be a whole number from 1 to 5.` }).int({ error: `The ${label} rating must be a whole number from 1 to 5.` }).min(1, { error: `The ${label} rating must be from 1 to 5.` }).max(5, { error: `The ${label} rating must be from 1 to 5.` }).nullable().optional();

/** Trims, drops blanks and removes case-insensitive duplicates, keeping the first spelling and the order. */
export function dedupeWords(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const w = raw.trim();
    if (!w || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    out.push(w);
  }
  return out;
}

/** A list of short labels in the trader's words (entry models, confluences): trimmed, deduped case-insensitively. */
const wordList = (one: string, many: string, maxItems: number, maxLength: number, example: string) =>
  z
    .array(
      z.string({ error: `Each ${one} must be text, e.g. ${example}.` }).trim().max(maxLength, { error: `Keep each ${one} under ${maxLength} characters.` }),
      { error: `The ${many} must be a list of words, e.g. ["${example}"].` },
    )
    .max(100, { error: `Add at most ${maxItems} ${many}.` })
    .transform(dedupeWords)
    .pipe(z.array(z.string()).max(maxItems, { error: `Add at most ${maxItems} ${many}; remove some.` }))
    .default([]);

export const SIZE_INPUT_UNITS = ["quote", "base", "risk"] as const;

/**
 * How the position size was typed (e.g. 654.91 USD at 59,235.47). Stored as
 * typed, for display only: `quantity` stays the authoritative size and no
 * figure is ever recomputed from this.
 *
 *   "quote": amount in the quote currency, converted at `price`;
 *   "base":  amount in the instrument's unit;
 *   "risk":  amount is the risk in the account currency (`currency`), the size
 *            worked out from the entry (`price`) and the stop. The trade's
 *            initial risk is that amount (riskBasis "manual").
 * Older rows hold "quote" or "base" only; both still parse.
 */
export const sizeInputSchema = z.object({
  unit: z.enum(SIZE_INPUT_UNITS, { error: "Size entered as: choose the quote currency (e.g. USD), the instrument's own unit (e.g. BTC), or the risk (e.g. 20 USD)." }),
  amount: positive("size as entered", "654.91"),
  currency: z
    .string({ error: "Size entered as: enter the currency or unit, e.g. USD or BTC." })
    .trim()
    .min(1, { error: "Size entered as: enter the currency or unit, e.g. USD or BTC." })
    .transform(normalizeCurrency)
    .pipe(z.string().regex(/^[A-Z0-9]{2,12}$/, { error: "Size entered as: use a currency or unit code such as USD, USDT or BTC." })),
  price: positive("price used to convert the size", "59235.47"),
});
export type SizeInput = z.infer<typeof sizeInputSchema>;

/**
 * The entry-model list and the legacy single `entryModel`, made consistent:
 * the list wins when it has entries; a caller that sends only `entryModel`
 * (older forms, CSV import) gets a one-item list. `entryModel` is always the
 * first of the list (or "").
 */
export function resolveEntryModels(input: { entryModels?: readonly string[] | null; entryModel?: string | null }): { entryModels: string[]; entryModel: string } {
  const list = dedupeWords(input.entryModels ?? []);
  const legacy = (input.entryModel ?? "").trim();
  const entryModels = list.length ? list : legacy ? [legacy] : [];
  return { entryModels, entryModel: entryModels[0] ?? "" };
}

export const fillInputSchema = z.object({
  side: z.enum(["entry", "exit"], { error: "Each fill is either an entry or an exit." }),
  executedAt: isoDateTime("when the fill happened"),
  price: positive("fill price", "1.08500"),
  quantity: positive("fill quantity", "0.50"),
  fee: anyNumber("fill fee", "0.70").default(0),
  note: trimmed(300, "fill note"),
});
export type FillInput = z.infer<typeof fillInputSchema>;

export const tradeMediaInputSchema = z.object({
  mediaId: id("A screenshot is missing its image. Remove it and add it again."),
  kind: z.enum(MEDIA_KINDS, { error: "Choose the screenshot kind: before, entry, exit, post or other." }).default("other"),
  caption: trimmed(200, "screenshot caption"),
  position: z.number().int().min(0).default(0),
});
export type TradeMediaInput = z.infer<typeof tradeMediaInputSchema>;

/** Fields common to every trade, regardless of asset class. */
const tradeBaseSchema = z.object({
  accountId: id("Choose the account this trade was taken on."),
  phaseId: optionalId("Choose a phase of that account, or “No phase”."),
  direction: z.enum(DIRECTIONS, { error: "Choose the direction: long or short." }),
  status: z.enum(TRADE_STATUSES, { error: "Choose the status: open, closed or cancelled." }).default("closed"),
  tradeDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "The trade date must be a date like 2026-03-20 (year-month-day), or blank." })
    .nullable()
    .optional(),
  openedAt: isoDateTime("when the trade was opened"),
  closedAt: isoDateTime("when the trade was closed").nullable().optional(),

  entryPrice: positive("entry price", "1.08500"),
  exitPrice: nullablePositive("exit price", "1.08750"),
  stopLoss: nullablePositive("stop loss", "1.08300"),
  takeProfit: nullablePositive("take profit", "1.09000"),
  quantity: positive("size (lots or quantity)", "0.50"),

  riskBasis: z.enum(["stop_loss", "manual"], { error: "Base the risk on the stop loss or enter it by hand." }).default("stop_loss"),
  manualRisk: nonNegative("initial risk", "250"),
  balanceAtEntry: nonNegative("balance at entry", "100000"),

  commission: cost("commission").default(0),
  otherCosts: cost("other costs").default(0),
  /** manual = broker gross (before costs); manual_net = broker final P&L (after costs). */
  pnlSource: z.enum(["calculated", "manual", "manual_net"], { error: "Choose how the P&L is found: calculated, or the broker's figure." }).default("calculated"),
  manualGross: nullableNumber("broker's P&L", "-42.50"),

  timeframe: z.enum([...TIMEFRAMES, ""], { error: `Choose a timeframe from the list (${TIMEFRAMES.join(", ")}).` }).default(""),
  marketBias: trimmed(60, "market bias"),
  /** Legacy single entry model; the server derives it from `entryModels` (see resolveEntryModels). */
  entryModel: trimmed(80, "entry model"),
  entryModels: wordList("entry model", "entry models", 10, 80, "OTE"),
  /** Context timeframes (HTF analysis); `timeframe` stays the execution timeframe. */
  analysisTimeframes: z
    .array(z.enum(TIMEFRAMES, { error: `Each context timeframe must be one of ${TIMEFRAMES.join(", ")}.` }), { error: `The context timeframes must be a list, e.g. ["4h", "1D"].` })
    .max(20, { error: "Choose at most 6 context timeframes." })
    .transform((list) => [...new Set(list)])
    .pipe(z.array(z.enum(TIMEFRAMES)).max(6, { error: "Choose at most 6 context timeframes." }))
    .default([]),
  confluences: wordList("confluence", "confluences", 20, 60, "FVG"),
  sizeInput: sizeInputSchema.nullable().default(null),

  strategyIds: z.array(id("One of the chosen strategies isn't valid. Choose it again.")).max(20, { error: "Choose at most 20 strategies and setups." }).default([]),
  planFollowed: z.enum(PLAN_FOLLOWED, { error: "Followed the plan: choose yes, no or partly." }).nullable().optional(),
  followedRules: z.boolean({ error: "Followed the rules: choose yes or no." }).nullable().optional(),
  emotionBefore: trimmed(200, "feeling before"),
  emotionDuring: trimmed(200, "feeling during"),
  emotionAfter: trimmed(200, "feeling after"),
  executionRating: rating("execution"),
  disciplineRating: rating("discipline"),
  mistakeTagIds: z.array(id("One of the chosen mistake tags isn't valid. Choose it again.")).max(20, { error: "Choose at most 20 mistake tags." }).default([]),

  /** The trade idea in one or two sentences. */
  thesis: trimmed(1000, "thesis"),
  entryReason: trimmed(2000, "entry reasoning"),
  exitReason: trimmed(2000, "exit reasoning"),
  notes: trimmed(5000, "notes"),
  lesson: trimmed(2000, "lesson"),
  privateNotes: trimmed(5000, "private notes"),

  mae: nullableNumber("MAE", "150"),
  mfe: nullableNumber("MFE", "400"),

  media: z.array(tradeMediaInputSchema).max(30, { error: "Attach at most 30 screenshots to one trade." }).default([]),
  fills: z.array(fillInputSchema).max(100, { error: "Enter at most 100 fills for one trade." }).default([]),
});

export const forexTradeInputSchema = tradeBaseSchema.extend({
  /**
   * The Forex pair (an active tj_instruments row with asset_class "forex").
   * Omitted only by legacy callers: the seeded EURUSD pair is used then.
   */
  instrumentId: optionalId("Choose the Forex pair you traded, e.g. EURUSD."),
  session: z.enum(FOREX_SESSIONS, { error: "Choose a session from the list, or Auto-detect." }).or(z.literal("auto")).nullable().default("auto"),
  swap: anyNumber("swap", "-1.20").default(0),
  /** Quote → account currency, needed only when the account is in neither the pair's base nor its quote currency. */
  quoteToAccountRate: nullablePositive("quote → account currency rate", "1.27"),
});
export type ForexTradeInput = z.infer<typeof forexTradeInputSchema>;

export const cryptoTradeInputSchema = tradeBaseSchema.extend({
  instrumentId: id("Choose the instrument you traded."),
  contractSize: nullablePositive("contract size", "1"),
  leverage: nullablePositive("leverage", "10"),
  liquidationPrice: nullablePositive("liquidation price", "58000"),
  fees: nullableNumber("fees", "4.20"),
  makerFees: nullableNumber("maker fees", "1.10"),
  takerFees: nullableNumber("taker fees", "3.10"),
  entryLiquidity: z.enum(["maker", "taker"], { error: "The entry fill is either maker or taker." }).default("taker"),
  exitLiquidity: z.enum(["maker", "taker"], { error: "The exit fill is either maker or taker." }).default("taker"),
  funding: anyNumber("funding", "-3.10").default(0),
  settlementToAccountRate: nullablePositive("settlement → account currency rate", "1"),
});
export type CryptoTradeInput = z.infer<typeof cryptoTradeInputSchema>;

/**
 * Shared cross-field checks (times, exit requirement). Run after the asset-specific parse.
 * A closed trade's exit comes from its exit price, its exit fills (which must add up to
 * the entries: calc/fills.ts resolvePosition checks that), or the broker's P&L.
 */
export function checkTradeTimes(input: {
  status: string;
  openedAt: string;
  closedAt?: string | null;
  exitPrice?: number | null;
  pnlSource: string;
  manualGross?: number | null;
  fills?: readonly { side: string }[];
}) {
  const issues: { field: string; message: string }[] = [];
  const opened = new Date(input.openedAt).getTime();
  if (!Number.isFinite(opened)) issues.push({ field: "openedAt", message: "Opened: enter a real date and time, e.g. 2026-03-20 09:30." });
  if (input.status === "closed") {
    const hasExit = typeof input.exitPrice === "number" && input.exitPrice > 0;
    const hasExitFills = (input.fills ?? []).some((f) => f.side === "exit");
    const hasManual = (input.pnlSource === "manual" || input.pnlSource === "manual_net") && typeof input.manualGross === "number";
    if (!hasExit && !hasExitFills && !hasManual) {
      issues.push({ field: "exitPrice", message: "Exit price: a closed trade needs an exit price greater than 0, exit fills, or the broker's P&L." });
    }
    if (input.closedAt) {
      const closed = new Date(input.closedAt).getTime();
      if (!Number.isFinite(closed)) issues.push({ field: "closedAt", message: "Closed: enter a real date and time, e.g. 2026-03-20 15:45." });
      else if (Number.isFinite(opened) && closed < opened) {
        issues.push({ field: "closedAt", message: "Closed: the close time can't be before the open time. Enter a time at or after the open." });
      }
    } else {
      issues.push({ field: "closedAt", message: "Closed: enter when the trade was closed (date and time)." });
    }
  }
  if (input.status === "open" && input.exitPrice) {
    issues.push({ field: "exitPrice", message: "Exit price: an open trade has no exit price yet. Clear it, or mark the trade closed." });
  }
  return issues;
}
