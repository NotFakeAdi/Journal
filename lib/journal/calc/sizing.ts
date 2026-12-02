/**
 * Position size typed in money (the quote currency, e.g. 654.91 USD) or in the
 * instrument's own unit (BTC, contracts, lots), and the conversion between them.
 * Pure and client-safe; the trade form and its validator share it.
 *
 *   linear (USDT/USD-margined perpetuals, futures, CFDs, spot):
 *       base quantity = amount ÷ (price × contract size)
 *   inverse (coin-margined, contract size = quote value per contract):
 *       contracts     = amount ÷ contract size            (no price needed)
 *   Forex:
 *       lots          = amount ÷ (price × contract size)
 *
 * The quantity is rounded to the instrument's quantity precision; the value of
 * the rounded quantity and the difference from what was typed are reported so
 * the form can say what the rounding cost.
 */

import { round } from "./common";

export type SizingKind = "linear" | "inverse" | "forex";
export type SizeUnit = "quote" | "base";

export type SizingSpec = {
  kind: SizingKind;
  contractSize: number;
  quantityPrecision: number;
  /** The currency a "quote" amount is in, e.g. USD for BTCUSD, JPY for USDJPY. */
  quoteCurrency: string;
  /** What one unit of quantity is called: "BTC", "contracts", "lots". */
  unitLabel: string;
};

/** Inverse contracts are sized in quote value per contract: the price is not needed. */
export function sizingNeedsPrice(kind: SizingKind): boolean {
  return kind !== "inverse";
}

/** What one unit of the instrument's quantity is called, for labels and messages. */
export function sizeUnitLabel(assetClass: "forex" | "crypto", quantityUnit: string | null | undefined, baseAsset: string): string {
  if (assetClass === "forex") return "lots";
  if (!quantityUnit || quantityUnit === "coins") return baseAsset.toUpperCase();
  return quantityUnit;
}

/** Value of a quantity in the quote currency (unrounded). Null when it can't be valued. */
export function quantityToQuote(spec: SizingSpec, quantity: number, price: number | null | undefined): number | null {
  if (!(quantity > 0) || !(spec.contractSize > 0)) return null;
  if (spec.kind === "inverse") return quantity * spec.contractSize;
  if (!(typeof price === "number" && price > 0)) return null;
  return quantity * price * spec.contractSize;
}

export type QuoteToQuantity =
  | {
      ok: true;
      /** Exact quotient before rounding. */
      raw: number;
      /** Rounded to the quantity precision: what is saved. */
      quantity: number;
      /** Value of the rounded quantity in the quote currency. */
      value: number;
      /** value − amount (negative: the rounded size is worth less than typed). */
      difference: number;
      /** difference as a percentage of the amount. */
      differencePct: number;
      rounded: boolean;
    }
  | { ok: false; reason: "amount" | "price" | "contractSize" }
  | { ok: false; reason: "tooSmall"; raw: number; minimum: number; minimumValue: number | null };

/** An amount in the quote currency → the quantity in the instrument's unit. */
export function quoteToQuantity(spec: SizingSpec, amount: number, price: number | null | undefined): QuoteToQuantity {
  if (!(amount > 0) || !Number.isFinite(amount)) return { ok: false, reason: "amount" };
  if (!(spec.contractSize > 0)) return { ok: false, reason: "contractSize" };
  const p = typeof price === "number" && price > 0 ? price : null;
  if (sizingNeedsPrice(spec.kind) && p === null) return { ok: false, reason: "price" };
  const raw = spec.kind === "inverse" ? amount / spec.contractSize : amount / ((p as number) * spec.contractSize);
  const places = Math.max(0, Math.min(12, spec.quantityPrecision));
  const quantity = round(raw, places);
  if (!(quantity > 0)) {
    const minimum = 10 ** -places;
    return { ok: false, reason: "tooSmall", raw, minimum, minimumValue: quantityToQuote(spec, minimum, p) };
  }
  const value = quantityToQuote(spec, quantity, p) as number;
  const difference = round(value - amount, 8);
  return { ok: true, raw, quantity, value, difference, differencePct: round((difference / amount) * 100, 6), rounded: quantity !== round(raw, 12) };
}

/** Rounding worth mentioning: at least one cent (or 0.01 of the quote currency). */
export function roundingMatters(r: { rounded: boolean; difference: number }): boolean {
  return r.rounded && Math.abs(r.difference) >= 0.005;
}
/** Rounding worth a warning: 1% of the typed amount or more. */
export const ROUNDING_WARN_PCT = 1;

/**
 * The amount to show when switching an existing quantity to the quote unit:
 * the fewest decimals (2 to 8) that convert back to exactly the same quantity,
 * so flipping the unit switch never changes the size.
 */
export function quoteAmountFor(spec: SizingSpec, quantity: number, price: number | null | undefined): string | null {
  const value = quantityToQuote(spec, quantity, price);
  if (value === null) return null;
  for (let places = 2; places <= 8; places++) {
    const text = trimZeros(round(value, places).toFixed(places));
    const back = quoteToQuantity(spec, Number(text), price);
    if (back.ok && back.quantity === round(quantity, spec.quantityPrecision)) return text;
  }
  return trimZeros(round(value, 8).toFixed(8));
}

function trimZeros(fixed: string): string {
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
}

/** Margin for a notional at a leverage (same currency as the notional). Null without a leverage. */
export function marginFor(notional: number | null, leverage: number | null | undefined): number | null {
  if (notional === null || !(typeof leverage === "number" && leverage > 0)) return null;
  return notional / leverage;
}

/* ----------------------------- unit detection ----------------------------- */

export type SizeTokens = { quote: string[]; base: string[] };

const DOLLARS = new Set(["USD", "USDT", "USDC", "FDUSD", "USDE", "DAI", "PYUSD"]);
const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };

/**
 * The words and signs that mark a typed size as money or as the instrument's
 * unit. Dollar stablecoins count as dollars ("$" and "usdt" both mean the
 * quote amount on a USDT pair). The base asset (e.g. "btc") marks the unit only
 * when the size is counted in coins; on a contracts instrument "btc" is not a
 * contract, so it is left unrecognised.
 */
export function sizeTokens(i: { assetClass: "forex" | "crypto"; baseAsset: string; quoteCurrency: string; quantityUnit?: string | null }): SizeTokens {
  const quote = i.quoteCurrency.toUpperCase();
  const quoteTokens = new Set<string>([quote.toLowerCase()]);
  if (DOLLARS.has(quote)) for (const d of ["usd", "usdt", "usdc", "$", "dollar", "dollars"]) quoteTokens.add(d);
  for (const [sign, code] of Object.entries(SYMBOLS)) if (code === quote) quoteTokens.add(sign);
  const base = new Set<string>();
  const unit = i.assetClass === "forex" ? "lots" : (i.quantityUnit ?? "coins");
  if (unit === "coins") for (const w of [i.baseAsset.toLowerCase(), "coin", "coins"]) base.add(w);
  if (unit === "contracts") for (const w of ["contract", "contracts", "ct", "cts"]) base.add(w);
  if (unit === "lots") for (const w of ["lot", "lots"]) base.add(w);
  if (unit === "units") for (const w of ["unit", "units"]) base.add(w);
  // A base asset that is also a quote word (never in practice) stays a quote word.
  for (const q of quoteTokens) base.delete(q);
  return { quote: [...quoteTokens], base: [...base] };
}

export type DetectedSize = {
  /** The unit the text names, or null when it names none. */
  unit: SizeUnit | null;
  /** The text without the unit word or sign (unchanged when nothing was recognised). */
  amount: string;
  /** The word or sign that was read ("$", "usd", "btc"). */
  token?: string;
  /** A trailing word that names no unit of this instrument ("eur" on BTCUSD). */
  unknown?: string;
};

/**
 * Reads "$654.91", "654.91 usd", "654.91$", "0.011 BTC" as a unit plus an
 * amount. Only a complete word counts, so "654.91 us" (still being typed) is
 * left alone. A lone "$" is read too, so typing it first switches the unit.
 */
export function detectSizeUnit(text: string, tokens: SizeTokens): DetectedSize {
  const raw = text.trim();
  const m = raw.match(/^([$€£¥₹])?\s*([0-9][0-9.,\s]*|[.,][0-9][0-9.,\s]*)?\s*([a-z]+|[$€£¥₹])?$/i);
  if (!m || (!m[1] && !m[3])) return { unit: null, amount: text };
  const amount = (m[2] ?? "").trim();
  const lead = m[1];
  const trail = m[3]?.toLowerCase();
  const kind = (t: string | undefined): SizeUnit | null | undefined => (t === undefined ? undefined : tokens.quote.includes(t) ? "quote" : tokens.base.includes(t) ? "base" : null);
  const a = kind(lead);
  const b = kind(trail);
  if (a === null || b === null) return { unit: null, amount: text, unknown: a === null ? lead : trail };
  // "$5 btc": two different units named at once; read as neither.
  if (a && b && a !== b) return { unit: null, amount: text };
  return { unit: (a ?? b) as SizeUnit, amount, token: lead ?? trail };
}

/* --------------------------- contract-size check --------------------------- */

/**
 * A size counted in coins with a contract size other than 1 is almost
 * certainly a misconfigured instrument: one coin is always one coin, so the
 * contract size silently scales notional, margin, risk and P&L. (The case that
 * prompted this: a BTCUSD perpetual set to contract size 0.01 in coins made
 * every figure 100× too small.)
 */
export function contractSizeWarning(i: { symbol: string; baseAsset: string; quantityUnit?: string | null; contractSize: number }, overridden = false): string | null {
  if ((i.quantityUnit ?? "coins") !== "coins") return null;
  const cs = i.contractSize;
  if (!(cs > 0) || cs === 1) return null;
  const factor = cs < 1 ? round(1 / cs, 6) : round(cs, 6);
  const how = cs < 1 ? `${factor}× too small` : `${factor}× too large`;
  const where = overridden ? `The contract size entered on this trade is ${cs}` : `${i.symbol} is set up with a contract size of ${cs}`;
  return `${where}, but its size is counted in coins, where one coin is always 1 ${i.baseAsset.toUpperCase()}. That is almost certainly a misconfigured instrument: notional, margin, risk and P&L come out ${how}. Set the contract size to 1, or change the quantity unit to contracts if your exchange sizes in contracts.`;
}
