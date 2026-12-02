/**
 * Reporting-currency conversion from rates you enter (tj_fx_rates). Nothing is
 * fetched and nothing is assumed: an amount with no rate stays in its own
 * currency and is listed as missing, so a combined total is never invented.
 */

import { round } from "./common";

export type FxRate = { from: string; to: string; rate: number; asOf: string };

/** The latest rate on or before `onOrBefore` (or the latest overall), direct or inverted. */
export function findRate(rates: FxRate[], from: string, to: string, onOrBefore?: string): { rate: number; asOf: string; inverted: boolean } | null {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  if (f === t) return { rate: 1, asOf: "", inverted: false };
  const candidates = rates
    .filter((r) => r.rate > 0 && (!onOrBefore || r.asOf <= onOrBefore))
    .flatMap((r) => {
      const rf = r.from.toUpperCase();
      const rt = r.to.toUpperCase();
      if (rf === f && rt === t) return [{ rate: r.rate, asOf: r.asOf, inverted: false }];
      if (rf === t && rt === f) return [{ rate: 1 / r.rate, asOf: r.asOf, inverted: true }];
      return [];
    })
    .sort((a, b) => b.asOf.localeCompare(a.asOf));
  return candidates[0] ?? null;
}

export type Converted = {
  currency: string;
  /**
   * Sum of the parts that could be converted; null when nothing could. When
   * `missing` is not empty this is a PARTIAL sum: never show it as the total
   * (use completeTotal()).
   */
  total: number | null;
  parts: { currency: string; amount: number; rate: number | null; asOf: string | null; converted: number | null }[];
  missing: string[];
  method: string;
};

/** The converted total only when every currency had a rate; otherwise null (shown as "—", with the missing currencies listed). */
export function completeTotal(c: Pick<Converted, "total" | "missing">): number | null {
  return c.missing.length ? null : c.total;
}

export function convertTotals(amounts: { currency: string; amount: number }[], to: string, rates: FxRate[], onOrBefore?: string): Converted {
  const target = to.toUpperCase();
  const merged = new Map<string, number>();
  for (const a of amounts) merged.set(a.currency.toUpperCase(), (merged.get(a.currency.toUpperCase()) ?? 0) + a.amount);
  const parts = [...merged].map(([currency, amount]) => {
    const r = findRate(rates, currency, target, onOrBefore);
    return { currency, amount: round(amount, 2), rate: r?.rate ?? null, asOf: r?.asOf || null, converted: r ? round(amount * r.rate, 2) : null };
  });
  const missing = parts.filter((p) => p.converted === null).map((p) => p.currency);
  const convertible = parts.filter((p) => p.converted !== null);
  return {
    currency: target,
    total: convertible.length ? round(convertible.reduce((s, p) => s + (p.converted as number), 0), 2) : null,
    parts,
    missing,
    method: `Converted to ${target} with the latest manual rate${onOrBefore ? ` on or before ${onOrBefore}` : ""} for each currency.`,
  };
}
