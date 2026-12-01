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

export type CalcIssue = { field: string; message: string };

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
