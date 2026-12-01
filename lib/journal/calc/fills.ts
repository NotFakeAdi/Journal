/**
 * Partial entries and exits → the averages the P&L formulas need.
 *
 * Linear instruments (P&L proportional to price) use the quantity-weighted
 * arithmetic mean. Inverse (coin-margined) instruments, whose P&L is
 * proportional to 1/price, use the quantity-weighted harmonic mean. With those
 * averages, P&L on the averages equals the sum of P&L per fill exactly.
 */

import type { ContractType } from "../constants";
import { round } from "./common";

export type Fill = { side: "entry" | "exit"; price: number; quantity: number; fee?: number };

export type FillSummary = {
  entryQuantity: number;
  exitQuantity: number;
  averageEntry: number | null;
  averageExit: number | null;
  fees: number;
  /** Still open: entered more than was exited. */
  openQuantity: number;
};

function average(fills: Fill[], contractType: ContractType): number | null {
  const q = fills.reduce((s, f) => s + f.quantity, 0);
  if (q <= 0) return null;
  if (contractType === "inverse") {
    const inv = fills.reduce((s, f) => s + f.quantity / f.price, 0);
    return inv > 0 ? round(q / inv, 10) : null;
  }
  return round(fills.reduce((s, f) => s + f.price * f.quantity, 0) / q, 10);
}

export function summarizeFills(fills: Fill[], contractType: ContractType = "linear"): FillSummary {
  const valid = fills.filter((f) => f.quantity > 0 && f.price > 0);
  const entries = valid.filter((f) => f.side === "entry");
  const exits = valid.filter((f) => f.side === "exit");
  const entryQuantity = round(entries.reduce((s, f) => s + f.quantity, 0));
  const exitQuantity = round(exits.reduce((s, f) => s + f.quantity, 0));
  return {
    entryQuantity,
    exitQuantity,
    averageEntry: average(entries, contractType),
    averageExit: average(exits, contractType),
    fees: round(valid.reduce((s, f) => s + (f.fee ?? 0), 0)),
    openQuantity: round(Math.max(0, entryQuantity - exitQuantity)),
  };
}
