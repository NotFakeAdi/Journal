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
 *
 * Size from risk (the risk typed in the account currency, e.g. 20 USD) works
 * the size out from the entry and the stop, valued exactly as the engines value
 * risk (calc/forex.ts, calc/crypto.ts: the loss at the stop, converted to the
 * account currency at the stop price):
 *
 *   linear crypto:  quantity  = risk ÷ (|entry − stop| × contract size), settlement → account
 *   Forex:          lots      = risk ÷ (|entry − stop| × contract size), quote → account at the stop
 *   inverse crypto: contracts = risk ÷ (contract size × |1/stop − 1/entry|) in the base asset,
 *                               × the stop price when the account is in the quote currency
 *
 * That quantity is rounded DOWN to the quantity precision, so the risk at the
 * stop never exceeds what was typed.
 */

import type { Direction } from "../constants";
import { isNum, round, stopIsValid } from "./common";
import { settlementPnl, settlementToAccount, type CryptoSpec } from "./crypto";
import { quoteToAccount, type ForexSpec } from "./forex";

export type SizingKind = "linear" | "inverse" | "forex";
export type SizeUnit = "quote" | "base" | "risk";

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

/** The words and signs that name money in a currency ("usd", "$", "dollars"…), lower case. Dollar stablecoins count as dollars. */
function moneyTokens(currency: string): string[] {
  const code = currency.toUpperCase();
  const out = new Set<string>([code.toLowerCase()]);
  if (DOLLARS.has(code)) for (const d of ["usd", "usdt", "usdc", "$", "dollar", "dollars"]) out.add(d);
  for (const [sign, c] of Object.entries(SYMBOLS)) if (c === code) out.add(sign);
  return [...out];
}

/**
 * The words and signs that mark a typed size as money or as the instrument's
 * unit. Dollar stablecoins count as dollars ("$" and "usdt" both mean the
 * quote amount on a USDT pair). The base asset (e.g. "btc") marks the unit only
 * when the size is counted in coins; on a contracts instrument "btc" is not a
 * contract, so it is left unrecognised.
 */
export function sizeTokens(i: { assetClass: "forex" | "crypto"; baseAsset: string; quoteCurrency: string; quantityUnit?: string | null }): SizeTokens {
  const quoteTokens = new Set<string>(moneyTokens(i.quoteCurrency));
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
  unit: "quote" | "base" | null;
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
  const kind = (t: string | undefined): "quote" | "base" | null | undefined => (t === undefined ? undefined : tokens.quote.includes(t) ? "quote" : tokens.base.includes(t) ? "base" : null);
  const a = kind(lead);
  const b = kind(trail);
  if (a === null || b === null) return { unit: null, amount: text, unknown: a === null ? lead : trail };
  // "$5 btc": two different units named at once; read as neither.
  if (a && b && a !== b) return { unit: null, amount: text };
  return { unit: (a ?? b) as "quote" | "base", amount, token: lead ?? trail };
}

/* ----------------------------- size from risk ----------------------------- */

/**
 * The engine that values this trade's risk, with the spec the form calculates
 * with (the contract-size override included) and the conversion rate entered
 * on the trade: quote → account for Forex, settlement → account for crypto.
 */
export type RiskEngine =
  | { assetClass: "forex"; spec: ForexSpec; rate?: number | null }
  | { assetClass: "crypto"; spec: CryptoSpec; rate?: number | null };

export type RiskSizing = {
  engine: RiskEngine;
  quantityPrecision: number;
  direction: Direction;
  entry: number | null | undefined;
  stop: number | null | undefined;
  accountCurrency: string;
};

/** The currency the engine measures the loss in before converting it: the quote currency (Forex) or the settlement currency (crypto). */
export function riskSourceCurrency(engine: RiskEngine): string {
  return (engine.assetClass === "forex" ? engine.spec.quoteCurrency : engine.spec.settlementCurrency).toUpperCase();
}

/** The loss at the stop in the engine's currency, unrounded (calc/forex.ts and calc/crypto.ts, initial risk). */
function rawLossAtStop(s: RiskSizing, entry: number, stop: number, quantity: number): number {
  const e = s.engine;
  return e.assetClass === "forex" ? Math.abs(entry - stop) * quantity * e.spec.contractSize : Math.abs(settlementPnl(e.spec, s.direction, entry, stop, quantity));
}

/** The loss at the stop converted to the account currency, at the stop price: the engines' own conversion functions. */
function lossInAccount(s: RiskSizing, entry: number, stop: number, quantity: number): { value: number; rate: number; method: string } | null {
  const e = s.engine;
  const loss = rawLossAtStop(s, entry, stop, quantity);
  return e.assetClass === "forex" ? quoteToAccount(loss, e.spec, s.accountCurrency, stop, e.rate) : settlementToAccount(loss, e.spec, s.accountCurrency, stop, e.rate);
}

const positive = (v: number | null | undefined): v is number => isNum(v) && v > 0;

/**
 * The risk at the stop for a quantity, in the account currency, exactly as
 * calculateForex / calculateCrypto value a stop-based initial risk. Null when
 * it can't be valued (no entry or stop, a stop on the wrong side, no rate).
 */
export function riskAtStop(s: RiskSizing, quantity: number): number | null {
  if (!(quantity > 0) || !positive(s.entry) || !positive(s.stop) || !(s.engine.spec.contractSize > 0)) return null;
  if (!stopIsValid(s.direction, s.entry, s.stop)) return null;
  return lossInAccount(s, s.entry, s.stop, quantity)?.value ?? null;
}

export type RiskToQuantity =
  | {
      ok: true;
      /** Exact quotient before rounding down. */
      raw: number;
      /** Rounded down to the quantity precision: what is saved. */
      quantity: number;
      /** The risk at the stop of `quantity`, in the account currency: never more than `typed`. */
      risk: number;
      typed: number;
      /** typed − risk (0 or more). */
      shortfall: number;
      /** shortfall as a percentage of what was typed. */
      shortfallPct: number;
      rounded: boolean;
      /** How the loss was converted to the account currency; null when it is already in it. */
      conversion: { from: string; to: string; rate: number; method: string } | null;
    }
  | { ok: false; reason: "amount" | "entry" | "stop" | "entryAndStop" | "stopSide" | "contractSize" }
  | { ok: false; reason: "rate"; from: string; to: string }
  | { ok: false; reason: "tooSmall"; raw: number; minimum: number; minimumRisk: number | null };

/** Rounding down never needs more than a step or two of correction; this only guards against a runaway loop. */
const MAX_STEPS = 4;

/** A risk in the account currency → the size whose loss at the stop is that risk, rounded down to the quantity precision. */
export function riskToQuantity(s: RiskSizing, amount: number): RiskToQuantity {
  if (!(amount > 0) || !Number.isFinite(amount)) return { ok: false, reason: "amount" };
  const { entry, stop } = s;
  if (!positive(entry) && !positive(stop)) return { ok: false, reason: "entryAndStop" };
  if (!positive(entry)) return { ok: false, reason: "entry" };
  if (!positive(stop)) return { ok: false, reason: "stop" };
  if (!(s.engine.spec.contractSize > 0)) return { ok: false, reason: "contractSize" };
  if (!stopIsValid(s.direction, entry, stop)) return { ok: false, reason: "stopSide" };
  const perUnit = lossInAccount(s, entry, stop, 1);
  if (!perUnit) return { ok: false, reason: "rate", from: riskSourceCurrency(s.engine), to: s.accountCurrency.toUpperCase() };

  // The engines' own rate turns the unrounded loss per unit into the account currency.
  const raw = amount / (rawLossAtStop(s, entry, stop, 1) * perUnit.rate);
  const places = Math.max(0, Math.min(12, s.quantityPrecision));
  const step = 10 ** -places;
  const quantityOf = (steps: number) => round(steps * step, places);
  const riskOf = (steps: number) => lossInAccount(s, entry, stop, quantityOf(steps))?.value ?? Infinity;
  const fits = (steps: number) => steps <= 0 || riskOf(steps) <= amount + 1e-9;
  // Round down. A quotient a hair under a step from binary noise (0.0999999999 lots) still reaches it;
  // then the engine's own valuation decides, so the risk at the stop is never above what was typed.
  let steps = Math.floor(round(raw / step, 6));
  for (let i = 0; i < MAX_STEPS && !fits(steps); i++) steps -= 1;
  for (let i = 0; i < MAX_STEPS && fits(steps + 1); i++) steps += 1;
  if (!(steps > 0)) {
    const minRisk = riskOf(1);
    return { ok: false, reason: "tooSmall", raw, minimum: step, minimumRisk: Number.isFinite(minRisk) ? minRisk : null };
  }
  const quantity = quantityOf(steps);
  const risk = riskOf(steps);
  const shortfall = Math.max(0, round(amount - risk, 8));
  return {
    ok: true,
    raw,
    quantity,
    risk,
    typed: amount,
    shortfall,
    shortfallPct: round((shortfall / amount) * 100, 6),
    rounded: quantity !== round(raw, 12),
    conversion: perUnit.method === "none" ? null : { from: riskSourceCurrency(s.engine), to: s.accountCurrency.toUpperCase(), rate: perUnit.rate, method: perUnit.method },
  };
}

/**
 * The risk to show when switching an existing size to "Risk": the risk at the
 * stop in the fewest decimals (2 to 8) that size back to exactly the same
 * quantity, so flipping the switch never changes the size. Null when the size
 * can't be valued (no entry or stop, wrong side, no rate).
 */
export function riskAmountFor(s: RiskSizing, quantity: number): string | null {
  const risk = riskAtStop(s, quantity);
  if (risk === null) return null;
  const target = round(quantity, Math.max(0, Math.min(12, s.quantityPrecision)));
  for (let places = 2; places <= 8; places++) {
    const f = 10 ** places;
    for (const v of [round(risk, places), Math.ceil(round(risk * f, 6)) / f]) {
      const back = riskToQuantity(s, v);
      if (back.ok && back.quantity === target) return trimZeros(v.toFixed(places));
    }
  }
  return null;
}

/* Typed risk: "risk 20", "risk: $20", "$20 risk", "20R$". Conservative: the word "risk" (or R next to a money sign) must be there. */
const NUM = "([0-9][0-9.,]*|[.,][0-9][0-9.,]*)";
const MONEY = "([$€£¥₹]|[a-z]{3,7})";
const SIGN = "([$€£¥₹])";
const RISK_FIRST = new RegExp(`^risk(?:ed)?\\s*:?\\s*${MONEY}?\\s*${NUM}?\\s*${MONEY}?$`, "i");
const RISK_LAST = new RegExp(`^${MONEY}?\\s*${NUM}\\s*${MONEY}?\\s*risk(?:ed)?$`, "i");
const R_SIGN = new RegExp(`^${NUM}\\s*r\\s*${SIGN}$`, "i");
const MONEY_ONLY = new RegExp(`^${MONEY}?\\s*${NUM}?\\s*${MONEY}?$`, "i");

export type DetectedRisk = { amount: string; token: string };

/**
 * Reads a size typed as a risk in the account currency: "risk 20", "risk $20",
 * "$20 risk", "20 usd risk", "20R$". A money word or sign must be the account
 * currency's ("$20 risk" on a EUR account is left alone). A lone "risk" is read
 * too, so typing it first switches to sizing from risk.
 */
export function detectRiskSize(text: string, accountCurrency: string): DetectedRisk | null {
  const raw = text.trim();
  const money = moneyTokens(accountCurrency);
  const allMoney = (...t: (string | undefined)[]) => t.every((x) => x === undefined || money.includes(x.toLowerCase()));
  let m = raw.match(RISK_FIRST);
  if (m && allMoney(m[1], m[3])) return { amount: (m[2] ?? "").trim(), token: "risk" };
  m = raw.match(RISK_LAST);
  if (m && allMoney(m[1], m[3])) return { amount: m[2].trim(), token: "risk" };
  m = raw.match(R_SIGN);
  if (m && allMoney(m[2])) return { amount: m[1].trim(), token: `R${m[2]}` };
  return null;
}

/**
 * The amount in a risk typed while sizing from risk: the risk words and the
 * account currency's signs are part of how it was typed ("$20", "20 usd",
 * "risk 20" all mean 20). A money word of another currency is reported.
 */
export function riskAmountText(text: string, accountCurrency: string): { amount: string; unknown?: string } {
  const risk = detectRiskSize(text, accountCurrency);
  if (risk) return { amount: risk.amount };
  const raw = text.trim();
  const m = raw.match(MONEY_ONLY);
  if (!m || (!m[1] && !m[3])) return { amount: text };
  const money = moneyTokens(accountCurrency);
  const bad = [m[1], m[3]].find((t) => t !== undefined && !money.includes(t.toLowerCase()));
  if (bad) return { amount: text, unknown: bad };
  return { amount: (m[2] ?? "").trim() };
}

/** True when a word or sign names money in this currency ("$" and "usd" for USD). */
export function isMoneyToken(token: string, currency: string): boolean {
  return moneyTokens(currency).includes(token.toLowerCase());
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
