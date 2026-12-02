/**
 * Partial entries and exits → the averages the P&L formulas need.
 *
 * Linear instruments (P&L proportional to price) use the quantity-weighted
 * arithmetic mean. Inverse (coin-margined) instruments, whose P&L is
 * proportional to 1/price, use the quantity-weighted harmonic mean. With those
 * averages, P&L on the averages equals the sum of P&L per fill exactly.
 */

import type { ContractType } from "../constants";
import { type CalcIssue, round } from "./common";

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

export type ResolvedPosition = {
  entry: number;
  exit: number | null;
  quantity: number;
  /** Sum of the fills' own fees (account currency), added on top of any entered commission/fees. */
  fillFees: number;
  issues: CalcIssue[];
};

const fmtQty = (v: number, places: number) => String(round(v, places));

/**
 * The entry, exit and size a trade is calculated on, from its fills when it has any.
 *
 *  - Entry fills set the average entry and the position size.
 *  - Exit fills set the average exit, but only for a closed trade, and only when
 *    they add up to the position size (within the instrument's quantity
 *    precision). A partial exit cannot be "closed": P&L on the whole size at the
 *    average of a partial exit would be wrong (2 lots in, 1 out ≠ 2 lots closed).
 *  - A closed trade with entry fills and no exit fills closes the whole size at
 *    the exit price entered on the trade.
 *  - An open trade has no realized exit; its exit fills must not cover the whole size.
 */
export function resolvePosition(input: {
  status: string;
  entry: number;
  exit: number | null | undefined;
  quantity: number;
  fills: Fill[];
  contractType?: ContractType;
  /** Decimal places of the instrument's quantity (tj_instruments.quantity_precision). */
  quantityPrecision?: number | null;
}): ResolvedPosition {
  const exitIn = input.exit ?? null;
  const fs = summarizeFills(input.fills, input.contractType ?? "linear");
  const hasFills = fs.entryQuantity > 0 || fs.exitQuantity > 0;
  if (!hasFills) return { entry: input.entry, exit: exitIn, quantity: input.quantity, fillFees: round(fs.fees), issues: [] };

  const places = Math.max(0, Math.min(10, input.quantityPrecision ?? 8));
  const tolerance = 0.5 * 10 ** -places;
  const entry = fs.averageEntry ?? input.entry;
  const quantity = fs.entryQuantity > 0 ? fs.entryQuantity : input.quantity;
  const issues: CalcIssue[] = [];
  let exit = exitIn;

  if (input.status === "closed") {
    if (fs.exitQuantity > 0) {
      if (Math.abs(fs.exitQuantity - quantity) >= tolerance) {
        issues.push({
          field: "fills",
          message: `Exit fills total ${fmtQty(fs.exitQuantity, places)} but the position is ${fmtQty(quantity, places)}. A closed trade's exits must add up to its entries: add the missing exit fill, or keep the trade open.`,
        });
      } else {
        exit = fs.averageExit;
      }
    }
  } else if (input.status === "open" && fs.exitQuantity > 0 && fs.exitQuantity > quantity - tolerance) {
    issues.push({
      field: "fills",
      message: `The exit fills (${fmtQty(fs.exitQuantity, places)}) cover the whole position (${fmtQty(quantity, places)}). Mark the trade closed, or remove the extra exit fills.`,
    });
  }
  return { entry, exit, quantity, fillFees: round(fs.fees), issues };
}
