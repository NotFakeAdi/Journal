/**
 * Shared, asset-neutral trade arithmetic. Pure and client-safe.
 *
 * Conventions used throughout lib/journal/calc:
 *  - Money is a plain number in the currency named next to it.
 *  - `commission` and `otherCosts` are costs, entered as positive numbers.
 *  - `financing` (swap or funding) is signed: positive was received, negative was paid.
 *  - Net P&L = gross P&L − commission + financing − other costs.
 *  - Realized R = net P&L ÷ initial monetary risk (only when the risk is positive).
 */

import type { Direction } from "../constants";

export const dirSign = (d: Direction) => (d === "long" ? 1 : -1);

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Rounds away binary noise (0.1 + 0.2) without hiding real precision. */
export function round(value: number, places = 8): number {
  if (!Number.isFinite(value)) return value;
  const f = 10 ** places;
  return Math.round((value + Number.EPSILON * Math.sign(value)) * f) / f;
}

/**
 * Totals per key (e.g. per currency), summed unrounded and rounded once at the
 * end: rounding a running total at every step drifts (3 × 10.125 → 30.39, not 30.38).
 */
export function totalsByKey<T>(rows: Iterable<T>, key: (row: T) => string, value: (row: T) => number | null | undefined, places = 2): Record<string, number> {
  const raw: Record<string, number> = {};
  for (const row of rows) {
    const v = value(row);
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const k = key(row);
    raw[k] = (raw[k] ?? 0) + v;
  }
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, round(v, places)]));
}

export function netPnl(gross: number, costs: { commission?: number | null; financing?: number | null; otherCosts?: number | null }): number {
  return round(gross - (costs.commission ?? 0) + (costs.financing ?? 0) - (costs.otherCosts ?? 0));
}

/**
 * The gross P&L implied by a final (after-costs) P&L, so a broker's final figure can be entered as is:
 * gross = net + commission − financing + other costs.
 */
export function grossFromNet(net: number, costs: { commission?: number | null; financing?: number | null; otherCosts?: number | null }): number {
  return round(net + (costs.commission ?? 0) - (costs.financing ?? 0) + (costs.otherCosts ?? 0));
}

export function realizedR(net: number | null | undefined, initialRisk: number | null | undefined): number | null {
  if (!isNum(net) || !isNum(initialRisk) || initialRisk <= 0) return null;
  return round(net / initialRisk, 4);
}

/** Reward ÷ risk of the plan: distance to take-profit over distance to stop-loss. */
export function plannedRR(entry: number, stop: number | null | undefined, target: number | null | undefined): number | null {
  if (!isNum(stop) || !isNum(target)) return null;
  const risk = Math.abs(entry - stop);
  if (risk === 0) return null;
  return round(Math.abs(target - entry) / risk, 2);
}

export function riskPct(initialRisk: number | null | undefined, balance: number | null | undefined): number | null {
  if (!isNum(initialRisk) || !isNum(balance) || balance <= 0) return null;
  return round((initialRisk / balance) * 100, 3);
}

/** A stop on the wrong side of the entry (above a long, below a short) cannot define a risk. */
export function stopIsValid(direction: Direction, entry: number, stop: number): boolean {
  return direction === "long" ? stop < entry : stop > entry;
}

/**
 * A problem found while calculating a trade.
 *
 * Blocking (the default) means the trade cannot be saved as entered: a figure
 * would be wrong or missing — no entry/size, a stop on the wrong side, a spot
 * short, a missing contract size, P&L or fees that cannot be valued in the
 * account currency without a rate, exit fills that don't match the entries.
 * `severity: "info"` is shown but never blocks: the trade is still correct,
 * a derived figure is just left empty (e.g. risk on an open trade that has no
 * quote→account rate yet, so R stays blank).
 */
export type CalcIssue = { field: string; message: string; severity?: "blocking" | "info" };

/** Fields whose issues only concern valuing P&L/fees, which a cancelled trade never stores. */
const VALUATION_FIELDS = new Set(["quoteToAccountRate", "settlementToAccountRate", "fees"]);

/** The issues that must stop a save, for a trade with this status. Shared by the server and the form. */
export function blockingIssues(issues: readonly CalcIssue[], status: string): CalcIssue[] {
  return issues.filter((i) => i.severity !== "info" && !(status === "cancelled" && VALUATION_FIELDS.has(i.field)));
}

export type CalcResult = {
  /** P&L before costs, in the account currency (null when it cannot be converted). */
  gross: number | null;
  net: number | null;
  initialRisk: number | null;
  riskPct: number | null;
  plannedRR: number | null;
  realizedR: number | null;
  /** How a settlement currency other than the account currency was converted, if it was. */
  conversion: { from: string; to: string; rate: number; method: string } | null;
  issues: CalcIssue[];
};
