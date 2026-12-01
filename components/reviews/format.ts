import { formatMoney } from "@/components/journal/format";
import type { CurrencyAmount, PeriodStatus } from "@/lib/journal/reports";
import type { ReviewKind, ReviewScope } from "@/lib/journal/constants";

/** Review vocabulary and small formatters. Client- and server-safe. */

export const KIND_LABELS: Record<ReviewKind, string> = { weekly: "Weekly", monthly: "Monthly" };
export const SCOPE_LABELS: Record<ReviewScope, string> = { forex: "Forex", crypto: "Crypto", combined: "Combined" };

/** "+$120.00 · −€40.00" — one figure per currency, never summed. */
export function formatAmounts(amounts: CurrencyAmount[], signed = true): string {
  if (!amounts.length) return "—";
  return amounts.map((a) => formatMoney(a.amount, a.currency, signed)).join(" · ");
}

export function periodWord(kind: ReviewKind): string {
  return kind === "weekly" ? "week" : "month";
}

export function statusLabel(status: PeriodStatus, kind: ReviewKind): string {
  if (status === "provisional") return kind === "weekly" ? "Provisional · week to date" : "Provisional · month to date";
  if (status === "future") return "Not started";
  return "Period ended";
}

export function reviewHref(id: string): string {
  return `/reviews/${id}`;
}

export function listHref(kind: ReviewKind, scope: ReviewScope): string {
  return `/reviews?kind=${kind}&scope=${scope}`;
}
