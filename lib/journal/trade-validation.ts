/**
 * Field-by-field checks for the trade form (Forex and crypto), the fills
 * editor, the screenshot rows and the trade-list filters, each with a
 * suggested correction where one can be inferred. Pure and client-safe.
 *
 * The maths is never repeated here: the form passes in what the engine already
 * worked out (resolvePosition for fills, calculateForex/calculateCrypto issues),
 * and this module only decides how to word it and what to suggest.
 */

import type { FieldIssue } from "./account-validation";
import { isRealDate } from "./account-validation";
import { blockingIssues, round, type CalcIssue } from "./calc/common";
import { summarizeFills, type ResolvedPosition } from "./calc/fills";
import { detectSizeUnit, quoteToQuantity, riskAmountText, riskToQuantity, ROUNDING_WARN_PCT, sizingNeedsPrice, type RiskSizing, type SizeTokens, type SizingSpec } from "./calc/sizing";
import { MEDIA_KINDS, TIMEFRAMES } from "./constants";

/* --------------------------------- keys ---------------------------------- */

export type TradeFieldKey =
  | "accountId"
  | "phaseId"
  | "instrumentId"
  | "direction"
  | "status"
  | "tradeDate"
  | "openedAt"
  | "closedAt"
  | "entryPrice"
  | "exitPrice"
  | "stopLoss"
  | "takeProfit"
  | "quantity"
  | "contractSize"
  | "manualRisk"
  | "balanceAtEntry"
  | "leverage"
  | "liquidationPrice"
  | "manualGross"
  | "commission"
  | "swap"
  | "fees"
  | "funding"
  | "makerFees"
  | "takerFees"
  | "otherCosts"
  | "quoteToAccountRate"
  | "settlementToAccountRate"
  | "executionRating"
  | "disciplineRating"
  | "mae"
  | "mfe"
  | "strategyIds"
  | "mistakeTagIds"
  | "entryModels"
  | "analysisTimeframes"
  | "confluences"
  | "emotionBefore"
  | "emotionDuring"
  | "emotionAfter"
  | "fills"
  | "media"
  /** An engine issue on a field the form has no input for. */
  | "calc";

export type FillColumn = "executedAt" | "price" | "quantity" | "fee";
export type MediaColumn = "kind" | "caption";
export type TradeIssueKey = TradeFieldKey | `fill.${number}.${FillColumn}` | `media.${number}.${MediaColumn}`;
export type TradeIssues = Partial<Record<TradeIssueKey, FieldIssue>>;

export const fillKey = (i: number, col: FillColumn): TradeIssueKey => `fill.${i}.${col}`;
export const mediaKey = (i: number, col: MediaColumn): TradeIssueKey => `media.${i}.${col}`;

/* ------------------------- suggestions that act -------------------------- */
/**
 * Most suggestions are a value for their own field. A few act on something
 * else (switch the direction, add the missing exit fill); their value carries
 * a prefix the form recognises with parseTradeSuggestion.
 */
export type TradeSuggestionAction =
  | { kind: "direction"; value: "long" | "short" }
  | { kind: "addExitFill"; quantity: string }
  | { kind: "status"; value: "closed" | "open" }
  | { kind: "swapDates" }
  /** Replace a chips field's whole list (deduplicated, shortened…). */
  | { kind: "setList"; items: string[] }
  /** A cleaned amount for the size typed in the quote currency. */
  | { kind: "sizeAmount"; value: string }
  /** A cleaned risk for the size worked out from the risk (account currency). */
  | { kind: "riskAmount"; value: string }
  /** Switch the size to the instrument's unit and use this quantity. */
  | { kind: "baseSize"; quantity: string };

/** Suggestion value that replaces a chips field's list. */
export const listSuggestion = (items: string[]) => `list:${JSON.stringify(items)}`;

export function parseTradeSuggestion(value: string): TradeSuggestionAction | null {
  if (value === "direction:long" || value === "direction:short") return { kind: "direction", value: value.slice(10) as "long" | "short" };
  if (value.startsWith("add-exit:")) return { kind: "addExitFill", quantity: value.slice(9) };
  if (value === "status:closed" || value === "status:open") return { kind: "status", value: value.slice(7) as "closed" | "open" };
  if (value === "swap-dates") return { kind: "swapDates" };
  if (value.startsWith("list:")) {
    try {
      const items: unknown = JSON.parse(value.slice(5));
      if (Array.isArray(items) && items.every((i) => typeof i === "string")) return { kind: "setList", items };
    } catch {
      return null;
    }
    return null;
  }
  if (value.startsWith("size-amount:")) return { kind: "sizeAmount", value: value.slice(12) };
  if (value.startsWith("risk-amount:")) return { kind: "riskAmount", value: value.slice(12) };
  if (value.startsWith("base-size:")) return { kind: "baseSize", quantity: value.slice(10) };
  return null;
}

/* -------------------------------- numbers -------------------------------- */

type NumberKind = "price" | "amount";

/**
 * A typed number. Returns the value, or the issue with a cleaned suggestion:
 * "$1,250" → 1250, "1,0850" (decimal comma) → 1.0850, "1 000" → 1000.
 * A lone comma followed by exactly three digits is read as a thousands
 * separator for amounts ("1,000" → 1000) and as a decimal comma for prices
 * ("1,085" → 1.085); the suggestion shows the reading so the user can check it.
 */
export function parseTypedNumber(input: string, { label, kind = "amount", example }: { label: string; kind?: NumberKind; example?: string }): { value: number } | { issue: FieldIssue } | null {
  const raw = input.trim();
  if (!raw) return null;
  let cleaned = raw.replace(/[\s$€£₹¥]/g, "").replace(/^(?:usd|eur|gbp|usdt|usdc)/i, "").replace(/(?:usd|eur|gbp|usdt|usdc)$/i, "").replace(/−/g, "-");
  const commas = (cleaned.match(/,/g) ?? []).length;
  if (commas) {
    if (cleaned.includes(".")) cleaned = cleaned.replace(/,/g, "");
    else if (commas > 1) cleaned = cleaned.replace(/,/g, "");
    else {
      const after = cleaned.split(",")[1] ?? "";
      cleaned = kind === "amount" && after.length === 3 ? cleaned.replace(",", "") : cleaned.replace(",", ".");
    }
  }
  const n = Number(cleaned);
  if (cleaned === "" || !Number.isFinite(n) || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(cleaned)) {
    return { issue: { message: `“${raw}” isn't a number. Enter the ${label} in digits${example ? `, e.g. ${example}` : ""}.` } };
  }
  if (cleaned !== raw) {
    const why = commas ? "Use a dot for decimals and no thousands separators." : "Numbers only: no spaces or currency signs.";
    return { issue: { message: why, suggestion: { label: `Use ${cleaned}`, value: cleaned } } };
  }
  return { value: n };
}

/** Rounds to `places` and prints without binary noise or exponent notation. */
export function formatPlaces(value: number, places: number): string {
  const r = round(value, places);
  const fixed = r.toFixed(Math.max(0, Math.min(12, places)));
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
}

const placesWord = (p: number) => (p === 0 ? "whole numbers" : `${p} decimal place${p === 1 ? "" : "s"}`);

type Precision = { places: number; what: string } | null;

/** A positive number (price, size, rate…), optionally within a number of decimal places. */
function checkPositive(input: string, opts: { label: string; required?: boolean; kind?: NumberKind; example?: string; precision?: Precision; requiredMessage?: string }): { value?: number; issue?: FieldIssue } {
  const raw = input.trim();
  if (!raw) return opts.required ? { issue: { message: opts.requiredMessage ?? `Enter the ${opts.label}${opts.example ? `, e.g. ${opts.example}` : ""}.` } } : {};
  const parsed = parseTypedNumber(raw, opts);
  if (!parsed) return {};
  if ("issue" in parsed) return { issue: parsed.issue };
  const n = parsed.value;
  if (n <= 0) {
    const abs = Math.abs(n);
    return {
      value: n,
      issue: { message: `The ${opts.label} must be greater than 0.`, suggestion: n < 0 ? { label: `Use ${String(abs)}`, value: String(abs) } : undefined },
    };
  }
  if (opts.precision && round(n, opts.precision.places) !== n) {
    const fixed = formatPlaces(n, opts.precision.places);
    const zero = Number(fixed) === 0;
    return {
      value: n,
      issue: {
        message: `${opts.precision.what} ${placesWord(opts.precision.places)}.${zero ? "" : ` Round to ${fixed}?`} (Change the precision on the Instruments page if your broker quotes more.)`,
        suggestion: zero ? undefined : { label: `Use ${fixed}`, value: fixed },
      },
    };
  }
  return { value: n };
}

/** A cost entered as a positive number. Negative → the positive value is suggested. */
function checkCost(input: string, label: string, severity: "error" | "warning" = "error", note = ""): FieldIssue | null {
  const parsed = parseTypedNumber(input, { label, example: "7.50" });
  if (!parsed) return null;
  if ("issue" in parsed) return parsed.issue;
  if (parsed.value < 0) {
    const abs = String(Math.abs(parsed.value));
    return { severity, message: `Enter the ${label} as a positive cost, e.g. ${abs}.${note}`, suggestion: { label: `Use ${abs}`, value: abs } };
  }
  return null;
}

/** An amount that can be 0 but not negative (risk, balance). */
function checkNonNegative(input: string, label: string, example: string): FieldIssue | null {
  const parsed = parseTypedNumber(input, { label, example });
  if (!parsed) return null;
  if ("issue" in parsed) return parsed.issue;
  if (parsed.value < 0) {
    const abs = String(Math.abs(parsed.value));
    return { message: `The ${label} can't be negative. Enter it as a positive amount, e.g. ${example}.`, suggestion: { label: `Use ${abs}`, value: abs } };
  }
  return null;
}

/** Any signed number (swap, funding, P&L, MAE/MFE). */
function checkSigned(input: string, label: string, example: string): FieldIssue | null {
  const parsed = parseTypedNumber(input, { label, example });
  return parsed && "issue" in parsed ? parsed.issue : null;
}

/* --------------------------------- times --------------------------------- */

const MINUTE = 60_000;
const pad = (n: number) => String(n).padStart(2, "0");
/** How the form shows an instant (browser time zone), for messages and labels. */
export function formatLocal(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const timeOf = (iso: string): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};
const nowIso = (now: number) => new Date(Math.floor(now / MINUTE) * MINUTE).toISOString();

/** A future instant: probably day and month swapped (12/10 for 10/12), else "now". Null when not in the future. */
function futureIssue(iso: string, now: number, what: string): FieldIssue | null {
  const t = timeOf(iso);
  if (t === null || !now || t <= now + MINUTE) return null;
  const d = new Date(t);
  const day = d.getDate();
  const month = d.getMonth() + 1;
  if (day <= 12 && day !== month) {
    const swapped = new Date(d.getFullYear(), day - 1, month, d.getHours(), d.getMinutes());
    if (swapped.getMonth() === day - 1 && swapped.getTime() <= now) {
      const iso2 = swapped.toISOString();
      return { severity: "warning", message: `${what} is in the future. Did you mean ${formatLocal(iso2)} (day and month swapped)?`, suggestion: { label: `Use ${formatLocal(iso2)}`, value: iso2 } };
    }
  }
  return { severity: "warning", message: `${what} is in the future.`, suggestion: { label: "Use now", value: nowIso(now) } };
}

/* ------------------------------- the trade -------------------------------- */

export type TradeValidationValues = {
  accountId: string;
  instrumentId: string;
  direction: "long" | "short";
  status: "open" | "closed" | "cancelled";
  tradeDate: string;
  openedAt: string;
  closedAt: string;
  entryPrice: string;
  exitPrice: string;
  stopLoss: string;
  takeProfit: string;
  quantity: string;
  riskBasis: "stop_loss" | "manual";
  manualRisk: string;
  balanceAtEntry: string;
  commission: string;
  otherCosts: string;
  pnlSource: "calculated" | "manual" | "manual_net";
  manualGross: string;
  executionRating: string;
  disciplineRating: string;
  mae: string;
  mfe: string;
  swap: string;
  quoteToAccountRate: string;
  contractSize: string;
  leverage: string;
  liquidationPrice: string;
  fees: string;
  makerFees: string;
  takerFees: string;
  funding: string;
  settlementToAccountRate: string;
  fills: { side: "entry" | "exit"; executedAt: string; price: string; quantity: string; fee: string }[];
  media: { kind: string; caption: string }[];
  /**
   * "quote": the size was typed as money (sizeAmount) and `quantity` is its conversion.
   * "risk": sizeAmount is the risk in the account currency and `quantity` is the size worked out from it.
   */
  sizeUnit?: "quote" | "base" | "risk";
  sizeAmount?: string;
  entryModels?: string[];
  analysisTimeframes?: string[];
  confluences?: string[];
  /** Feelings: chips joined with ", " into one text column each. */
  emotionBefore?: string;
  emotionDuring?: string;
  emotionAfter?: string;
};

export type TradeInstrumentSpec = {
  symbol: string;
  marketType: string;
  pricePrecision: number;
  quantityPrecision: number;
  minQuantity?: number | null;
  quantityUnit?: string;
};

/** A conversion rate the trade needs: which currencies, and why (shown under the field). */
export type RateNeed = { from: string; to: string; why: string };

export type TradeValidationContext = {
  assetClass: "forex" | "crypto";
  instrument: TradeInstrumentSpec | null;
  accountCurrency: string;
  /** Present when the field is shown on the form. */
  rates?: { quoteToAccountRate?: RateNeed | null; settlementToAccountRate?: RateNeed | null };
  /** resolvePosition(...) as the form's preview computed it. */
  position?: ResolvedPosition | null;
  /** Every issue the engine reported (fills, fees, calculation). */
  calcIssues?: readonly CalcIssue[];
  /** Epoch ms; 0 skips the "in the future" checks (e.g. before hydration). */
  now: number;
  /** For a size typed in the quote currency: how it converts, and at which price (the entry, or the fills' average entry). */
  sizing?: { spec: SizingSpec; price: number | null; tokens?: SizeTokens } | null;
  /** For a size worked out from the risk: the engine, entry (or the fills' average entry) and stop it is valued with. */
  riskSizing?: RiskSizing | null;
};

const FIELD_KEYS = new Set<string>([
  "accountId", "phaseId", "instrumentId", "direction", "status", "tradeDate", "openedAt", "closedAt", "entryPrice", "exitPrice", "stopLoss", "takeProfit", "quantity",
  "contractSize", "manualRisk", "balanceAtEntry", "leverage", "liquidationPrice", "manualGross", "commission", "swap", "fees", "funding", "makerFees", "takerFees",
  "otherCosts", "quoteToAccountRate", "settlementToAccountRate", "executionRating", "disciplineRating", "mae", "mfe", "strategyIds", "mistakeTagIds", "fills", "media",
  "entryModels", "analysisTimeframes", "confluences", "emotionBefore", "emotionDuring", "emotionAfter",
]);

export function isTradeFieldKey(key: string): key is TradeFieldKey {
  return FIELD_KEYS.has(key) || key === "calc";
}

/** A server error's field path ("fills.2.price", "media.0.caption", "stopLoss") → the form's issue key, or null when the form has no such input. */
export function issueKeyForServerField(path: string | undefined): TradeIssueKey | null {
  if (!path) return null;
  const parts = path.split(".");
  if (parts[0] === "fills") {
    const i = Number(parts[1]);
    const col = parts[2];
    if (Number.isInteger(i) && (col === "executedAt" || col === "price" || col === "quantity" || col === "fee")) return fillKey(i, col);
    return "fills";
  }
  if (parts[0] === "media") {
    const i = Number(parts[1]);
    const col = parts[2];
    if (Number.isInteger(i) && (col === "kind" || col === "caption")) return mediaKey(i, col);
    return "media";
  }
  // The size typed in money is shown in the size field; the single entry model is the first chip.
  if (parts[0] === "sizeInput") return "quantity";
  if (parts[0] === "entryModel") return "entryModels";
  return FIELD_KEYS.has(parts[0]) ? (parts[0] as TradeFieldKey) : null;
}

/** Every problem in the trade form, keyed by field. */
export function validateTrade(v: TradeValidationValues, ctx: TradeValidationContext): TradeIssues {
  const issues: TradeIssues = {};
  const set = (k: TradeIssueKey, issue: FieldIssue | null | undefined) => {
    if (issue && !issues[k]) issues[k] = issue;
  };
  const ins = ctx.instrument;
  const pricePrecision: Precision = ins ? { places: ins.pricePrecision, what: `${ins.symbol} prices use` } : null;
  const qtyPrecision: Precision = ins ? { places: ins.quantityPrecision, what: `${ins.symbol} sizes${ins.quantityUnit ? ` (${ins.quantityUnit})` : ""} use` } : null;
  const isLong = v.direction === "long";
  const closed = v.status === "closed";
  const sizeWord = ctx.assetClass === "forex" ? "lot size" : "quantity";
  const position = ctx.position ?? null;
  const validFills = v.fills.filter((f) => Number(f.price) > 0 && Number(f.quantity) > 0 && timeOf(f.executedAt) !== null);
  const hasEntryFills = validFills.some((f) => f.side === "entry");
  const hasExitFills = validFills.some((f) => f.side === "exit");

  /* ----- choices ----- */
  set("accountId", v.accountId ? null : { message: "Choose the account this trade was taken on." });
  set("instrumentId", v.instrumentId ? null : { message: ctx.assetClass === "forex" ? "Choose the pair you traded, e.g. EURUSD." : "Choose the instrument you traded, or add the pair below." });
  if (ctx.assetClass === "crypto" && ins?.marketType === "spot" && v.direction === "short") {
    set("direction", { message: `${ins.symbol} is a spot market, where you can only buy (long). To short, use a perpetual, futures or CFD instrument.`, suggestion: { label: "Make it a long", value: "long" } });
  }

  /* ----- prices ----- */
  const places = pricePrecision?.places ?? 8;
  const qPlaces = ins?.quantityPrecision ?? 8;
  const fmtP = (n: number) => formatPlaces(n, places);
  const fmtQ = (n: number) => formatPlaces(n, qPlaces);
  const fillEntry = hasEntryFills && position && position.entry > 0 ? position.entry : undefined;
  const fillQty = hasEntryFills && position && position.quantity > 0 ? position.quantity : undefined;

  const entry = checkPositive(v.entryPrice, {
    label: "entry price",
    required: fillEntry === undefined,
    kind: "price",
    example: ctx.assetClass === "forex" ? "1.08500" : "64250.5",
    precision: pricePrecision,
  });
  set("entryPrice", entry.issue);
  if (!entry.issue && fillEntry !== undefined && (entry.value === undefined || round(entry.value, places) !== round(fillEntry, places))) {
    set("entryPrice", {
      severity: "warning",
      message: `Your entry fills average ${fmtP(fillEntry)}; the trade is calculated on that${entry.value === undefined ? "" : ", not this figure"}.`,
      suggestion: { label: `Use ${fmtP(fillEntry)}`, value: fmtP(fillEntry) },
    });
  }
  const refEntry = fillEntry ?? (entry.issue ? undefined : entry.value);

  if (v.status !== "open") {
    const exitFromFills = closed && hasExitFills && position && position.exit && position.exit > 0 && !(position.issues ?? []).some((i) => i.field === "fills") ? position.exit : undefined;
    const exitRequired = closed && v.pnlSource === "calculated" && exitFromFills === undefined;
    const exit = checkPositive(v.exitPrice, {
      label: "exit price",
      required: exitRequired,
      kind: "price",
      precision: pricePrecision,
      requiredMessage: hasExitFills
        ? "A closed trade needs an exit price, or exit fills that add up to the position (see the fills below)."
        : "A closed trade needs an exit price, exit fills, or the broker's P&L (choose it under Result & costs).",
    });
    set("exitPrice", exit.issue);
    if (!exit.issue && exitFromFills !== undefined && exit.value !== undefined && round(exit.value, places) !== round(exitFromFills, places)) {
      set("exitPrice", { severity: "warning", message: `Your exit fills average ${fmtP(exitFromFills)}; the trade is calculated on that, not this figure.`, suggestion: { label: `Use ${fmtP(exitFromFills)}`, value: fmtP(exitFromFills) } });
    }
  }

  const stop = checkPositive(v.stopLoss, { label: "stop loss", kind: "price", precision: pricePrecision });
  const target = checkPositive(v.takeProfit, { label: "take profit", kind: "price", precision: pricePrecision });
  set("stopLoss", stop.issue);
  set("takeProfit", target.issue);
  const stopV = stop.issue ? undefined : stop.value;
  const targetV = target.issue ? undefined : target.value;
  const stopWrong = stopV !== undefined && refEntry !== undefined && (isLong ? stopV >= refEntry : stopV <= refEntry);
  const targetWrong = targetV !== undefined && refEntry !== undefined && (isLong ? targetV <= refEntry : targetV >= refEntry);
  const other = isLong ? "short" : "long";
  const mirror = (p: number) => (refEntry !== undefined ? round(2 * refEntry - p, places) : NaN);
  if (stopWrong && stopV !== undefined && refEntry !== undefined) {
    const side = `A ${v.direction}'s stop must be ${isLong ? "below" : "above"} the entry (${fmtP(refEntry)}).`;
    // Flipping a long to a short is not possible on a spot market.
    const canFlip = !(other === "short" && ins?.marketType === "spot");
    if (stopV === refEntry) {
      set("stopLoss", { message: `The stop can't equal the entry: there would be no risk to measure. ${side}` });
    } else if (targetWrong && canFlip) {
      // Stop and target both sit where they would for the other direction: the direction is the likely slip.
      set("stopLoss", { message: `${side} With the target on the other side too, did you mean this as a ${other}?`, suggestion: { label: `Make it a ${other}`, value: `direction:${other}` } });
    } else {
      const m = mirror(stopV);
      set("stopLoss", {
        message: `${side}${m > 0 ? ` The same distance on the right side is ${fmtP(m)}.` : ""}${canFlip ? ` Or did you mean this as a ${other}?` : ""}`,
        suggestion: m > 0 ? { label: `Use ${fmtP(m)}`, value: fmtP(m) } : canFlip ? { label: `Make it a ${other}`, value: `direction:${other}` } : undefined,
      });
    }
  }
  if (targetWrong && targetV !== undefined && refEntry !== undefined) {
    const m = mirror(targetV);
    set(
      "takeProfit",
      targetV === refEntry
        ? { severity: "warning", message: "The target equals the entry, so the planned reward is zero." }
        : stopWrong
          ? { severity: "warning", message: `This target is on the losing side for a ${v.direction}; see the stop.` }
          : {
              severity: "warning",
              message: `A ${v.direction}'s target is normally ${isLong ? "above" : "below"} the entry (${fmtP(refEntry)}); this one is on the losing side.`,
              suggestion: m > 0 ? { label: `Use ${fmtP(m)}`, value: fmtP(m) } : undefined,
            },
    );
  }

  /* ----- size ----- */
  // A size typed in money is checked first: its own problems explain an empty or odd conversion better than "enter the quantity".
  const quoteSize =
    v.sizeUnit === "quote" && ctx.sizing
      ? checkQuoteSize(v.sizeAmount ?? "", ctx.sizing, fillQty !== undefined)
      : v.sizeUnit === "risk" && ctx.riskSizing
        ? checkRiskSize(v.sizeAmount ?? "", ctx.riskSizing, ctx.sizing?.spec.unitLabel ?? (ctx.assetClass === "forex" ? "lots" : "units"), fillQty !== undefined)
        : null;
  if (quoteSize && quoteSize.severity !== "warning") set("quantity", quoteSize);
  const qty = checkPositive(v.quantity, {
    label: sizeWord,
    required: fillQty === undefined,
    example: ctx.assetClass === "forex" ? "0.50" : "0.25",
    precision: qtyPrecision,
    requiredMessage: `Enter the ${sizeWord}${ctx.assetClass === "forex" ? ", e.g. 0.50 lots" : ""}.`,
  });
  set("quantity", qty.issue);
  const min = ins?.minQuantity;
  if (!qty.issue && qty.value !== undefined && typeof min === "number" && min > 0 && qty.value < min) {
    set("quantity", { message: `The smallest ${ins!.symbol} size is ${String(min)}${ins!.quantityUnit ? ` ${ins!.quantityUnit}` : ""}.`, suggestion: { label: `Use ${String(min)}`, value: String(min) } });
  }
  if (!qty.issue && fillQty !== undefined && (qty.value === undefined || round(qty.value, qPlaces) !== round(fillQty, qPlaces))) {
    set("quantity", {
      severity: "warning",
      message: `Your entry fills add up to ${fmtQ(fillQty)}; the trade is sized from the fills${qty.value === undefined ? "" : ", not this figure"}.`,
      suggestion: { label: `Use ${fmtQ(fillQty)}`, value: fmtQ(fillQty) },
    });
  }
  if (quoteSize?.severity === "warning") set("quantity", quoteSize);
  if (ctx.assetClass === "crypto") {
    set("contractSize", checkPositive(v.contractSize, { label: "contract size", example: "1" }).issue);
    set("leverage", checkPositive(v.leverage, { label: "leverage", example: "10" }).issue);
    set("liquidationPrice", checkPositive(v.liquidationPrice, { label: "liquidation price", kind: "price", precision: pricePrecision }).issue);
  }

  /* ----- times ----- */
  const opened = timeOf(v.openedAt);
  set("openedAt", opened === null ? { message: v.openedAt ? "That isn't a real date and time." : "Enter when the trade was opened (date and time)." } : futureIssue(v.openedAt, ctx.now, "The open time"));
  if (v.status !== "open") {
    const closedT = timeOf(v.closedAt);
    if (closedT === null) {
      if (closed) set("closedAt", { message: v.closedAt ? "That isn't a real date and time." : "Enter when the trade was closed (date and time)." });
    } else if (opened !== null && closedT < opened) {
      // Usually the wrong day was picked: same clock time on the open day, if that's after the open.
      const o = new Date(opened);
      const c = new Date(closedT);
      const sameDay = new Date(o.getFullYear(), o.getMonth(), o.getDate(), c.getHours(), c.getMinutes());
      const ok = sameDay.getTime() >= opened && (!ctx.now || sameDay.getTime() <= ctx.now + MINUTE);
      set("closedAt", {
        message: `The close time can't be before the open time (${formatLocal(v.openedAt)}).${ok ? ` Same day as the open: ${formatLocal(sameDay.toISOString())}?` : ""}`,
        suggestion: ok ? { label: `Use ${formatLocal(sameDay.toISOString())}`, value: sameDay.toISOString() } : undefined,
      });
    } else {
      set("closedAt", futureIssue(v.closedAt, ctx.now, "The close time"));
    }
  }
  if (v.tradeDate) {
    if (!isRealDate(v.tradeDate)) set("tradeDate", { message: "Enter a real date, e.g. 2026-03-20." });
    else if (ctx.now) {
      const d = new Date(ctx.now);
      const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      if (v.tradeDate > today) set("tradeDate", { severity: "warning", message: "The trade date is in the future.", suggestion: { label: `Use today (${today})`, value: today } });
    }
  }

  /* ----- risk ----- */
  // Sized from risk: the typed risk is the initial risk, and the size field already checks it.
  if (v.riskBasis === "manual" && v.sizeUnit !== "risk") {
    if (!v.manualRisk.trim()) set("manualRisk", { severity: "warning", message: `Enter the amount you risked in ${ctx.accountCurrency}, or base the risk on the stop loss.` });
    else set("manualRisk", checkNonNegative(v.manualRisk, "initial risk", "250"));
  }
  set("balanceAtEntry", checkNonNegative(v.balanceAtEntry, "balance at entry", "100000"));

  /* ----- result & costs ----- */
  if (v.pnlSource !== "calculated") {
    if (!v.manualGross.trim()) {
      if (closed) set("manualGross", { severity: "warning", message: `Enter the P&L in ${ctx.accountCurrency} exactly as your broker shows it (a loss with a minus sign, e.g. -42.50), or choose “Calculate from prices”.` });
    } else set("manualGross", checkSigned(v.manualGross, "P&L", "-42.50"));
  }
  if (ctx.assetClass === "forex") {
    set("commission", checkCost(v.commission, "commission"));
    set("swap", checkSigned(v.swap, "swap", "-1.20 (paid) or 0.80 (received)"));
  } else {
    const rebate = " A negative fee would count as a rebate.";
    set("fees", checkCost(v.fees, "fees", "warning", rebate));
    set("makerFees", checkCost(v.makerFees, "maker fees", "warning", rebate));
    set("takerFees", checkCost(v.takerFees, "taker fees", "warning", rebate));
    set("funding", checkSigned(v.funding, "funding", "-3.10 (paid) or 1.25 (received)"));
  }
  set("otherCosts", checkCost(v.otherCosts, "other costs"));

  /* ----- conversion rates ----- */
  for (const field of ["quoteToAccountRate", "settlementToAccountRate"] as const) {
    const need = ctx.rates?.[field];
    if (!need) continue;
    const raw = field === "quoteToAccountRate" ? v.quoteToAccountRate : v.settlementToAccountRate;
    if (raw.trim()) {
      set(field, checkPositive(raw, { label: `${need.from}→${need.to} rate`, kind: "price" }).issue);
      continue;
    }
    const engine = (ctx.calcIssues ?? []).find((i) => i.field === field);
    if (!engine) continue;
    const blocking = blockingIssues([engine], v.status).length > 0;
    if (!blocking && engine.severity !== "info") continue;
    set(field, {
      severity: blocking ? "error" : "warning",
      message: `${need.why} Enter how many ${need.to} one ${need.from} was worth${closed ? " when the trade closed" : ""}, from your broker's statement or a chart. It is never fetched or guessed.${blocking ? ` Or enter the broker's P&L instead.` : ""}`,
    });
  }

  /* ----- ratings and excursions ----- */
  for (const k of ["executionRating", "disciplineRating"] as const) {
    const raw = v[k].trim();
    if (raw && !/^[1-5]$/.test(raw)) {
      const n = Math.min(5, Math.max(1, Math.round(Number(raw))));
      set(k, { message: "Ratings go from 1 to 5.", suggestion: Number.isFinite(n) ? { label: `Use ${n}`, value: String(n) } : undefined });
    }
  }
  set("mae", checkSigned(v.mae, "MAE", "150"));
  set("mfe", checkSigned(v.mfe, "MFE", "400"));

  /* ----- fills ----- */
  const fillsTimeWindow = { opened, closed: v.status !== "open" ? timeOf(v.closedAt) : null };
  v.fills.forEach((f, i) => {
    const blank = !f.price.trim() && !f.quantity.trim() && !f.executedAt;
    const label = `Fill ${i + 1}`;
    if (blank) {
      set(fillKey(i, "price"), { message: `${label} is empty: fill it in or remove the row.` });
      return;
    }
    const t = timeOf(f.executedAt);
    if (t === null) set(fillKey(i, "executedAt"), { message: `Enter when fill ${i + 1} happened (date and time).` });
    else {
      const future = futureIssue(f.executedAt, ctx.now, "This fill's time");
      if (future) set(fillKey(i, "executedAt"), future);
      else if (fillsTimeWindow.opened !== null && t < fillsTimeWindow.opened - MINUTE)
        set(fillKey(i, "executedAt"), { severity: "warning", message: `This fill is before the trade's open time (${formatLocal(v.openedAt)}).` });
      else if (fillsTimeWindow.closed !== null && t > fillsTimeWindow.closed + MINUTE)
        set(fillKey(i, "executedAt"), { severity: "warning", message: `This fill is after the trade's close time (${formatLocal(v.closedAt)}).` });
    }
    set(fillKey(i, "price"), checkPositive(f.price, { label: "fill price", required: true, kind: "price", precision: pricePrecision, requiredMessage: `Enter the price of fill ${i + 1}.` }).issue);
    set(fillKey(i, "quantity"), checkPositive(f.quantity, { label: "fill quantity", required: true, precision: qtyPrecision, requiredMessage: `Enter the quantity of fill ${i + 1}.` }).issue);
    set(fillKey(i, "fee"), checkCost(f.fee, "fill fee", "warning", " A negative fee would count as a rebate."));
  });
  const fillEngine = (position?.issues ?? []).find((i) => i.field === "fills");
  if (fillEngine && position) {
    const summary = summarizeFills(
      validFills.map((f) => ({ side: f.side, price: Number(f.price), quantity: Number(f.quantity) })),
    );
    const qp = ins?.quantityPrecision ?? 8;
    const diff = round(position.quantity - summary.exitQuantity, qp);
    if (closed && diff > 0) {
      const q = formatPlaces(diff, qp);
      set("fills", {
        message: `Exit fills total ${formatPlaces(summary.exitQuantity, qp)} but the position is ${formatPlaces(position.quantity, qp)}: ${q} is still to exit. A closed trade's exits must add up to its entries.`,
        suggestion: { label: `Add an exit fill of ${q}`, value: `add-exit:${q}` },
      });
    } else if (closed && diff < 0) {
      set("fills", {
        message: `Exit fills total ${formatPlaces(summary.exitQuantity, qp)}, ${formatPlaces(-diff, qp)} more than the position (${formatPlaces(position.quantity, qp)}). Reduce or remove an exit fill.`,
      });
    } else if (v.status === "open") {
      set("fills", { message: fillEngine.message, suggestion: { label: "Mark it closed", value: "status:closed" } });
    } else set("fills", { message: fillEngine.message });
  }

  /* ----- screenshots ----- */
  v.media.forEach((m, i) => {
    if (!(MEDIA_KINDS as readonly string[]).includes(m.kind)) set(mediaKey(i, "kind"), { message: "Choose before, entry, exit, post or other.", suggestion: { label: "Use Other", value: "other" } });
    const caption = m.caption.trim();
    if (caption.length > 200) set(mediaKey(i, "caption"), { message: `Keep the caption under 200 characters (it has ${caption.length}).`, suggestion: { label: "Shorten to 200", value: caption.slice(0, 200) } });
    else if (m.caption && !caption) set(mediaKey(i, "caption"), { severity: "warning", message: "The caption is only spaces.", suggestion: { label: "Clear it", value: "" } });
  });

  /* ----- chips fields ----- */
  set("entryModels", checkTagList(v.entryModels ?? [], { label: "entry model", plural: "entry models", ...TAG_LIMITS.entryModels }));
  set("analysisTimeframes", checkTagList(v.analysisTimeframes ?? [], { label: "context timeframe", plural: "context timeframes", ...TAG_LIMITS.analysisTimeframes, allowed: TIMEFRAMES, normalize: normalizeTimeframe }));
  set("confluences", checkTagList(v.confluences ?? [], { label: "confluence", plural: "confluences", ...TAG_LIMITS.confluences }));
  for (const [k, when] of [["emotionBefore", "before"], ["emotionDuring", "during"], ["emotionAfter", "after"]] as const) {
    const raw = v[k];
    if (raw === undefined) continue;
    set(k, checkTagList(splitTags(raw), { label: `feeling ${when}`, plural: `feelings ${when}`, ...TAG_LIMITS.emotion }));
  }

  /* ----- engine issues on fields that had nothing of their own ----- */
  const blocking = new Set(blockingIssues(ctx.calcIssues ?? [], v.status));
  for (const issue of ctx.calcIssues ?? []) {
    const key: TradeIssueKey = FIELD_KEYS.has(issue.field) ? (issue.field as TradeFieldKey) : "calc";
    // Rate fields were explained above; a missing entry/size is already "enter the …".
    if (issues[key]) continue;
    if (blocking.has(issue)) set(key, { message: issue.message });
    else if (issue.severity === "info") set(key, { message: issue.message, severity: "warning" });
  }
  return issues;
}

/** Labels for the summary next to the save button. */
export const TRADE_FIELD_LABELS: Record<TradeFieldKey, string> = {
  accountId: "Account",
  phaseId: "Phase",
  instrumentId: "Instrument",
  direction: "Direction",
  status: "Status",
  tradeDate: "Trade date",
  openedAt: "Opened",
  closedAt: "Closed",
  entryPrice: "Entry price",
  exitPrice: "Exit price",
  stopLoss: "Stop loss",
  takeProfit: "Take profit",
  quantity: "Size",
  contractSize: "Contract size",
  manualRisk: "Initial risk",
  balanceAtEntry: "Balance at entry",
  leverage: "Leverage",
  liquidationPrice: "Liquidation price",
  manualGross: "Broker's P&L",
  commission: "Commission",
  swap: "Swap",
  fees: "Fees",
  funding: "Funding",
  makerFees: "Maker fees",
  takerFees: "Taker fees",
  otherCosts: "Other costs",
  quoteToAccountRate: "Conversion rate",
  settlementToAccountRate: "Conversion rate",
  executionRating: "Execution rating",
  disciplineRating: "Discipline rating",
  mae: "MAE",
  mfe: "MFE",
  strategyIds: "Strategies",
  mistakeTagIds: "Mistakes",
  entryModels: "Entry models",
  analysisTimeframes: "Context timeframes",
  confluences: "Confluences",
  emotionBefore: "Feeling before",
  emotionDuring: "Feeling during",
  emotionAfter: "Feeling after",
  fills: "Fills",
  media: "Screenshots",
  calc: "Calculation",
};

const FILL_COLUMN_LABELS: Record<FillColumn, string> = { executedAt: "time", price: "price", quantity: "quantity", fee: "fee" };

export function tradeIssueLabel(key: string): string {
  const fill = key.match(/^fill\.(\d+)\.(\w+)$/);
  if (fill) return `Fill ${Number(fill[1]) + 1} ${FILL_COLUMN_LABELS[fill[2] as FillColumn] ?? ""}`.trim();
  const media = key.match(/^media\.(\d+)\.(\w+)$/);
  if (media) return `Screenshot ${Number(media[1]) + 1} ${media[2]}`;
  return TRADE_FIELD_LABELS[key as TradeFieldKey] ?? key;
}

/* ------------------------------ list filters ------------------------------ */

export type TradeFilterKey = "from" | "to";

/** The trade list's date range. `today` is YYYY-MM-DD in the browser's zone ("" to skip the future check). */
export function validateTradeFilters(v: { from: string; to: string }, today: string): Partial<Record<TradeFilterKey, FieldIssue>> {
  const out: Partial<Record<TradeFilterKey, FieldIssue>> = {};
  for (const k of ["from", "to"] as const) if (v[k] && !isRealDate(v[k])) out[k] = { message: "Enter a real date, e.g. 2026-03-20." };
  if (!out.from && !out.to && v.from && v.to && v.from > v.to) {
    out.to = { message: `The end date is before the start date (${v.from}), so no trade can match.`, suggestion: { label: "Swap the dates", value: "swap-dates" } };
  }
  if (!out.from && v.from && today && v.from > today) {
    out.from = { severity: "warning", message: "The start date is in the future, so no trade can match yet.", suggestion: { label: `Use today (${today})`, value: today } };
  }
  return out;
}

/* --------------------------- size typed in money --------------------------- */

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The size typed in the quote currency (e.g. 654.91 USD): a number, positive, convertible at the entry price. */
export function checkQuoteSize(input: string, sizing: { spec: SizingSpec; price: number | null; tokens?: SizeTokens }, fromFills = false): FieldIssue | null {
  const { spec, price, tokens } = sizing;
  const cur = spec.quoteCurrency.toUpperCase();
  const unit = spec.unitLabel;
  const empty: FieldIssue | null = fromFills ? null : { message: `Enter the position size in ${cur}, e.g. 650, or switch the unit to ${unit}.` };
  let text = input.trim();
  if (!text) return empty;
  if (tokens) {
    const d = detectSizeUnit(text, tokens);
    if (d.unknown) return { message: `“${d.unknown}” isn't a unit for this instrument. Enter the size in ${cur}, or switch the unit to ${unit}.` };
    if (d.unit === "base") {
      return d.amount
        ? { message: `That size is in ${unit}, not ${cur}.`, suggestion: { label: `Use ${d.amount} ${unit}`, value: `base-size:${d.amount}` } }
        : { message: `Switch the unit to ${unit} to enter the size in ${unit}.` };
    }
    if (d.unit === "quote") text = d.amount;
  }
  const parsed = parseTypedNumber(text, { label: `size in ${cur}`, example: "654.91" });
  if (!parsed) return empty;
  if ("issue" in parsed) {
    const s = parsed.issue.suggestion;
    return { ...parsed.issue, suggestion: s ? { label: s.label, value: `size-amount:${s.value}` } : undefined };
  }
  const amount = parsed.value;
  if (amount <= 0) {
    const abs = String(Math.abs(amount));
    return { message: `The size in ${cur} must be greater than 0.`, suggestion: amount < 0 ? { label: `Use ${abs}`, value: `size-amount:${abs}` } : undefined };
  }
  if (sizingNeedsPrice(spec.kind) && !(typeof price === "number" && price > 0)) {
    return { message: `Sizing in ${cur} needs the entry price first: enter the entry price above, or switch the unit to ${unit}.` };
  }
  const r = quoteToQuantity(spec, amount, price);
  if (r.ok) {
    if (r.rounded && Math.abs(r.differencePct) >= ROUNDING_WARN_PCT) {
      const q = formatPlaces(r.quantity, spec.quantityPrecision);
      return {
        severity: "warning",
        message: `Sizes use ${placesWord(spec.quantityPrecision)}, so ${money(amount)} ${cur} becomes ${q} ${unit}, worth ${money(r.value)} ${cur}: ${money(Math.abs(r.difference))} ${r.difference < 0 ? "less" : "more"} than typed (${formatPlaces(Math.abs(r.differencePct), 1)}%).`,
      };
    }
    return null;
  }
  if (r.reason === "contractSize") return { message: "The instrument needs a contract size before a size in money can be converted. Set it on the Instruments page." };
  if (r.reason === "tooSmall") {
    const min = formatPlaces(r.minimum, spec.quantityPrecision);
    return {
      message: `${money(amount)} ${cur} is less than the smallest size this instrument records (${min} ${unit}${r.minimumValue !== null ? `, about ${money(r.minimumValue)} ${cur}` : ""}).`,
      suggestion: { label: `Use ${min} ${unit}`, value: `base-size:${min}` },
    };
  }
  return null;
}

/* ----------------------------- size from risk ----------------------------- */

/** Money to 2 decimals; amounts under a cent (a risk in BTC) keep their digits. */
const riskMoney = (n: number) => (n !== 0 && Math.abs(n) < 0.01 ? formatPlaces(n, 8) : money(n));

/**
 * The risk typed to size the position from (e.g. 20 USD): a number, positive,
 * and something the entry and stop can turn into a size. `unit` names the
 * instrument's unit ("BTC", "lots") for the switch-back hint.
 */
export function checkRiskSize(input: string, sizing: RiskSizing, unit: string, fromFills = false): FieldIssue | null {
  const cur = sizing.accountCurrency.toUpperCase();
  const empty: FieldIssue | null = fromFills ? null : { message: `Enter the risk in ${cur}, e.g. 20: the size is worked out from it, the entry and the stop. Or switch the unit to ${unit}.` };
  if (!input.trim()) return empty;
  const read = riskAmountText(input, cur);
  if (read.unknown) return { message: `“${read.unknown}” isn't this account's currency: the risk is entered in ${cur}, e.g. 20.` };
  const parsed = parseTypedNumber(read.amount, { label: `risk in ${cur}`, example: "20" });
  if (!parsed) return empty;
  if ("issue" in parsed) {
    const s = parsed.issue.suggestion;
    return { ...parsed.issue, suggestion: s ? { label: s.label, value: `risk-amount:${s.value}` } : undefined };
  }
  const amount = parsed.value;
  if (amount <= 0) {
    const abs = String(Math.abs(amount));
    return { message: `The risk must be greater than 0, e.g. 20 ${cur}.`, suggestion: amount < 0 ? { label: `Use ${abs}`, value: `risk-amount:${abs}` } : undefined };
  }
  const r = riskToQuantity(sizing, amount);
  if (r.ok) {
    if (r.rounded && r.shortfallPct >= ROUNDING_WARN_PCT) {
      return {
        severity: "warning",
        message: `Sizes use ${placesWord(sizing.quantityPrecision)}, so a risk of ${riskMoney(amount)} ${cur} becomes ${formatPlaces(r.quantity, sizing.quantityPrecision)} ${unit}, risking ${riskMoney(r.risk)} ${cur} at the stop: ${riskMoney(r.shortfall)} less than typed (${formatPlaces(r.shortfallPct, 1)}%).`,
      };
    }
    return null;
  }
  switch (r.reason) {
    case "amount":
      return empty;
    case "entryAndStop":
      return { message: `Sizing from risk needs the entry price and the stop loss: the size is the risk divided by what one ${unitWord(unit)} loses between them. Enter both above, or switch the unit to ${unit}.` };
    case "entry":
      return { message: `Sizing from risk needs the entry price: the size is the risk divided by the distance from the entry to the stop. Enter the entry price above.` };
    case "stop":
      return { message: `Sizing from risk needs a stop loss: the size is the risk divided by the distance from the entry to the stop. Enter the stop loss, or switch the unit to ${unit}.` };
    case "stopSide":
      return { message: "The size can't be worked out from the risk while the stop is on the wrong side of the entry (see the stop loss)." };
    case "contractSize":
      return { message: "The instrument needs a contract size before a size can be worked out from the risk. Set it on the Instruments page." };
    case "rate":
      return { message: `The loss at the stop is in ${r.from}, so a ${r.from}→${r.to} rate is needed to size from a risk in ${r.to}. Enter the rate below, or switch the unit to ${unit}.` };
    case "tooSmall": {
      const min = formatPlaces(r.minimum, sizing.quantityPrecision);
      return {
        message: `A risk of ${riskMoney(amount)} ${cur} is less than the smallest size this instrument records risks at this stop (${min} ${unit}${r.minimumRisk !== null ? ` risks ${riskMoney(r.minimumRisk)} ${cur}` : ""}).`,
        suggestion: { label: `Use ${min} ${unit}`, value: `base-size:${min}` },
      };
    }
  }
}

/** "lots" → "lot", "contracts" → "contract"; a coin ("BTC") stays as is. */
function unitWord(unit: string): string {
  return /^(lots|contracts|units)$/.test(unit) ? unit.slice(0, -1) : unit;
}

/* ------------------------------ chips fields ------------------------------ */

/** Limits the server schema enforces for the chips fields (and the one text column each feeling is stored in). */
export const TAG_LIMITS = {
  entryModels: { maxItems: 10, maxLength: 80 },
  analysisTimeframes: { maxItems: 6, maxLength: 3 },
  confluences: { maxItems: 20, maxLength: 60 },
  emotion: { maxItems: 6, maxLength: 40, maxJoinedLength: 40 },
} as const;

/** A feelings column ("Calm, Focused") → chips. Splits on commas, so the round trip through joinTags is stable. */
export function splitTags(text: string): string[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}
export function joinTags(items: readonly string[]): string {
  return items.join(", ");
}

/**
 * A typed timeframe → one from TIMEFRAMES, when it clearly means one:
 * "4H", "4hr", "H4", "240", "240m" → "4h"; "daily", "D" → "1D"; "M15", "15min" → "15m".
 */
export function normalizeTimeframe(input: string): string | null {
  const t = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const list = TIMEFRAMES as readonly string[];
  const direct = list.find((x) => x.toLowerCase() === t);
  if (direct) return direct;
  let minutes: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d+)(?:m|min|mins|minute|minutes)$/) ?? t.match(/^m(\d+)$/) ?? t.match(/^(\d+)$/))) minutes = Number(m[1]);
  else if ((m = t.match(/^(\d+)(?:h|hr|hrs|hour|hours)$/) ?? t.match(/^h(\d+)$/))) minutes = Number(m[1]) * 60;
  else if ((m = t.match(/^(\d*)(?:d|day|days)$/)) || t === "daily") minutes = Number(m?.[1] || 1) * 1440;
  else if ((m = t.match(/^(\d*)(?:w|wk|week|weeks)$/)) || t === "weekly") minutes = Number(m?.[1] || 1) * 10080;
  if (minutes === null || !(minutes > 0)) return null;
  const candidate = minutes % 10080 === 0 ? `${minutes / 10080}W` : minutes % 1440 === 0 ? `${minutes / 1440}D` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
  return list.includes(candidate) ? candidate : null;
}

export type TagRules = {
  /** One item, in messages ("entry model"). */
  label: string;
  /** Several ("entry models"). */
  plural: string;
  maxItems: number;
  maxLength: number;
  /** For lists stored as one text column: the limit on the items joined with ", ". */
  maxJoinedLength?: number;
  /** Only these values (matched without case), e.g. timeframes. */
  allowed?: readonly string[];
  /** Maps a near miss onto an allowed value ("4hr" → "4h"). */
  normalize?: (text: string) => string | null;
  /** Known spellings: a typed "fvg" is added as "FVG". */
  suggestions?: readonly string[];
};

const quoted = (t: string, max = 40) => `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`;
const lower = (t: string) => t.toLowerCase();

/** The list as saved: every check the server makes, each with a fix where one is clear. */
export function checkTagList(items: readonly string[], rules: TagRules): FieldIssue | null {
  const { allowed, normalize } = rules;
  if (allowed) {
    const bad = items.filter((i) => !allowed.includes(i));
    if (bad.length) {
      const fixed = dedupeTags(items.map((i) => (allowed.includes(i) ? i : (normalize?.(i) ?? null))).filter((i): i is string => !!i));
      const allMapped = bad.every((b) => normalize?.(b));
      return {
        message: `${bad.map((b) => quoted(b)).join(", ")} ${bad.length === 1 ? "isn't" : "aren't"} on the list. Choose from ${allowed.join(", ")}.`,
        suggestion: allMapped ? { label: `Use ${fixed.join(", ")}`, value: listSuggestion(fixed) } : { label: bad.length === 1 ? "Remove it" : "Remove them", value: listSuggestion(fixed) },
      };
    }
  }
  const long = items.find((i) => i.length > rules.maxLength);
  if (long) {
    return {
      message: `${quoted(long)} has ${long.length} characters; keep each ${rules.label} to ${rules.maxLength}.`,
      suggestion: { label: "Shorten it", value: listSuggestion(items.map((i) => (i.length > rules.maxLength ? i.slice(0, rules.maxLength).trim() : i))) },
    };
  }
  if (items.length > rules.maxItems) {
    return {
      message: `Keep at most ${rules.maxItems} ${rules.plural} (there are ${items.length}).`,
      suggestion: { label: `Keep the first ${rules.maxItems}`, value: listSuggestion(items.slice(0, rules.maxItems)) },
    };
  }
  if (rules.maxJoinedLength !== undefined) {
    const length = joinTags(items).length;
    if (length > rules.maxJoinedLength) {
      let fit = items.length;
      while (fit > 0 && joinTags(items.slice(0, fit)).length > rules.maxJoinedLength) fit--;
      return {
        message: `The ${rules.plural} take ${length} characters together (with the commas); they fit in ${rules.maxJoinedLength}. Remove one or use shorter words.`,
        suggestion: fit > 0 ? { label: `Keep the first ${fit}`, value: listSuggestion(items.slice(0, fit)) } : undefined,
      };
    }
  }
  const unique = dedupeTags(items);
  if (unique.length < items.length) {
    const repeat = items.find((i, n) => items.findIndex((j) => lower(j) === lower(i)) !== n) as string;
    return { severity: "warning", message: `${quoted(repeat)} is listed twice.`, suggestion: { label: "Remove the repeat", value: listSuggestion(unique) } };
  }
  return null;
}

function dedupeTags(items: readonly string[]): string[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(lower(i)) ? false : (seen.add(lower(i)), true)));
}

/**
 * Text being typed into a chips field, before it becomes a chip.
 *  - `value`: what to add (known spelling applied), when nothing is wrong.
 *  - `issue`: what's wrong, with a fix where one is clear. `onCommit` issues
 *    (not on the list) are shown only when the user tries to add it, never
 *    while a word like "1" is still being typed towards "15m".
 */
export function checkTagDraft(draft: string, items: readonly string[], rules: TagRules): { value?: string; issue?: FieldIssue; onCommit?: boolean } {
  const text = draft.trim();
  if (!text) return {};
  let value = text;
  if (rules.allowed) {
    const exact = rules.allowed.find((a) => lower(a) === lower(text));
    if (!exact) {
      const near = rules.normalize?.(text);
      const fresh = near && !items.some((i) => lower(i) === lower(near));
      return {
        onCommit: true,
        issue: fresh
          ? { message: `${quoted(text)} isn't on the list. Did you mean ${near}?`, suggestion: { label: `Use ${near}`, value: near } }
          : { message: `${quoted(text)} isn't on the list. Choose from ${rules.allowed.join(", ")}.` },
      };
    }
    value = exact;
  } else {
    const known = rules.suggestions?.find((s) => lower(s) === lower(text));
    if (known) value = known;
  }
  if (items.some((i) => lower(i) === lower(value))) return { issue: { severity: "warning", message: `${quoted(value)} is already added.` } };
  if (items.length >= rules.maxItems) return { issue: { message: `That's the limit of ${rules.maxItems} ${rules.plural}. Remove one to add another.` } };
  if (value.length > rules.maxLength) {
    return { issue: { message: `Keep each ${rules.label} to ${rules.maxLength} characters (this has ${value.length}).`, suggestion: { label: `Shorten to ${rules.maxLength}`, value: value.slice(0, rules.maxLength).trim() } } };
  }
  if (rules.maxJoinedLength !== undefined) {
    const length = joinTags([...items, value]).length;
    if (length > rules.maxJoinedLength) {
      return { issue: { message: `With this one the ${rules.plural} would take ${length} characters together; they fit in ${rules.maxJoinedLength}. Use a shorter word or remove one.` } };
    }
  }
  return { value };
}
