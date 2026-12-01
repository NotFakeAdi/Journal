/**
 * Prop-firm business economics: money actually spent and received, kept apart
 * from trading P&L and account balances.
 *
 *  Costs          purchases + resets + activations + fees + other expenses
 *  Cash in        payouts received + refunds + other income
 *  Net cash flow  cash in − costs
 *  ROI            net cash flow ÷ costs × 100 (null without costs)
 *
 * Payouts requested and approved are tracked but are not cash until received.
 * Totals are per currency; see fx.ts to combine them.
 */

import type { TransactionKind } from "../constants";
import { round } from "./common";

export type Txn = { kind: TransactionKind; amount: number; currency: string };

export type Economics = {
  currency: string;
  purchases: number;
  resets: number;
  activations: number;
  fees: number;
  otherExpenses: number;
  costs: number;
  refunds: number;
  payoutsRequested: number;
  payoutsApproved: number;
  payoutsReceived: number;
  otherIncome: number;
  cashIn: number;
  netCashFlow: number;
  roi: number | null;
};

const FIELD: Record<TransactionKind, keyof Omit<Economics, "currency" | "costs" | "cashIn" | "netCashFlow" | "roi">> = {
  purchase: "purchases",
  reset: "resets",
  activation: "activations",
  fee: "fees",
  other_expense: "otherExpenses",
  refund: "refunds",
  payout_requested: "payoutsRequested",
  payout_approved: "payoutsApproved",
  payout_received: "payoutsReceived",
  other_income: "otherIncome",
};

export function economics(txns: Txn[]): Economics[] {
  const by = new Map<string, Economics>();
  for (const t of txns) {
    const currency = t.currency.toUpperCase();
    const row =
      by.get(currency) ??
      ({ currency, purchases: 0, resets: 0, activations: 0, fees: 0, otherExpenses: 0, costs: 0, refunds: 0, payoutsRequested: 0, payoutsApproved: 0, payoutsReceived: 0, otherIncome: 0, cashIn: 0, netCashFlow: 0, roi: null } satisfies Economics);
    row[FIELD[t.kind]] += Math.abs(t.amount);
    by.set(currency, row);
  }
  return [...by.values()]
    .map((r) => {
      const costs = r.purchases + r.resets + r.activations + r.fees + r.otherExpenses;
      const cashIn = r.payoutsReceived + r.refunds + r.otherIncome;
      const net = cashIn - costs;
      const rounded = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? round(v, 2) : v])) as Economics;
      return { ...rounded, costs: round(costs, 2), cashIn: round(cashIn, 2), netCashFlow: round(net, 2), roi: costs > 0 ? round((net / costs) * 100, 1) : null };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));
}
