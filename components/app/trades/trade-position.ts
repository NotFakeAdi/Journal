/**
 * How a trade's size reads on the read-only views (trade detail, compare,
 * shared trade). Pure and display-only: every figure here is derived from the
 * stored `quantity` (the authoritative size) and the trade's own contract-size
 * snapshot. `sizeInput` (how the size was typed) is shown as typed and is
 * never used for any calculation.
 *
 *   notional (linear, Forex) = quantity × contract size × entry   (quote currency)
 *   notional (inverse)       = quantity × contract size           (quote currency per contract)
 *   margin                   = notional ÷ leverage                (same currency)
 */

export type PositionInput = {
  assetClass: "forex" | "crypto" | string;
  quantity: number;
  entryPrice: number;
  /** The contract size saved with the trade (tj_forex_details / tj_crypto_details). */
  contractSize: number | null | undefined;
  contractType?: string | null;
  leverage?: number | null;
  quantityUnit?: string | null;
  baseAsset?: string | null;
  quoteCurrency?: string | null;
  pricePrecision?: number | null;
  sizeInput?: { unit: "quote" | "base" | "risk"; amount: number; currency: string; price: number } | null;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round2 = (v: number) => Math.round(v * 100) / 100;

function grouped(v: number, places: number): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
}

/** Up to `max` decimals, trailing zeros dropped ("0.01", "1.5"). */
function trimmed(v: number, max = 8): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: max });
}

/** The unit `quantity` is counted in: "BTC" for a coin-sized instrument, "lots" for Forex, "contracts" … */
export function quantityUnitLabel(p: Pick<PositionInput, "assetClass" | "quantityUnit" | "baseAsset" | "quantity">): string {
  if (p.assetClass === "forex") return p.quantity === 1 ? "lot" : "lots";
  if (p.quantityUnit === "coins" && p.baseAsset) return p.baseAsset;
  if (p.quantityUnit === "contracts") return p.quantity === 1 ? "contract" : "contracts";
  if (p.quantityUnit === "lots") return p.quantity === 1 ? "lot" : "lots";
  return p.quantityUnit || "units";
}

/** Notional at entry in the quote currency, or null when the inputs are missing. */
export function positionNotional(p: PositionInput): number | null {
  if (!finite(p.quantity) || !finite(p.entryPrice) || !finite(p.contractSize) || p.contractSize <= 0) return null;
  const value = p.contractType === "inverse" ? p.quantity * p.contractSize : p.quantity * p.contractSize * p.entryPrice;
  return round2(value);
}

/** Margin = notional ÷ leverage, in the notional's currency; null without a leverage. */
export function positionMargin(p: PositionInput): number | null {
  const n = positionNotional(p);
  return n !== null && finite(p.leverage) && p.leverage > 0 ? round2(n / p.leverage) : null;
}

/** "0.01 BTC (≈ 592.35 USD at 59,235.47)". */
export function positionText(p: PositionInput): string {
  // A coin-sized instrument whose contract size isn't 1: each unit is a fraction of a coin,
  // so say so and give the real coin amount ("1.104623 units of 0.01 BTC = 0.01104623 BTC").
  const cs = p.contractSize;
  const fractional = p.assetClass === "crypto" && p.quantityUnit === "coins" && p.contractType !== "inverse" && typeof cs === "number" && finite(cs) && cs !== 1 && !!p.baseAsset;
  const size = fractional
    ? `${trimmed(p.quantity)} units of ${trimmed(cs)} ${p.baseAsset} = ${trimmed(Math.round(p.quantity * cs * 1e10) / 1e10)} ${p.baseAsset}`
    : `${trimmed(p.quantity)} ${quantityUnitLabel(p)}`;
  const n = positionNotional(p);
  if (n === null || !p.quoteCurrency) return size;
  const places = Math.min(10, Math.max(0, p.pricePrecision ?? 2));
  return `${size} (≈ ${grouped(n, 2)} ${p.quoteCurrency} at ${grouped(p.entryPrice, places)})`;
}

/**
 * "Entered as 654.91 USD" (at the typed price when it differs from the entry),
 * "Sized from 20.00 USD risk" for a size worked out from the risk, or null when
 * nothing was recorded.
 */
export function sizeInputText(p: PositionInput): string | null {
  const s = p.sizeInput;
  if (!s || !finite(s.amount)) return null;
  // A risk in a coin (an inverse trade on a BTC account) can be under a cent: keep its digits.
  if (s.unit === "risk") return `Sized from ${s.amount < 0.01 ? trimmed(s.amount) : grouped(s.amount, 2)} ${s.currency} risk`;
  const amount = s.unit === "quote" ? grouped(s.amount, 2) : trimmed(s.amount);
  const places = Math.min(10, Math.max(0, p.pricePrecision ?? 2));
  const at = finite(s.price) && s.price !== p.entryPrice ? ` at ${grouped(s.price, places)}` : "";
  return `Entered as ${amount} ${s.currency}${at}`;
}

/** The formula behind the notional, with the trade's own numbers ("0.01 × 1 × 59,235.47"). */
export function notionalFormula(p: PositionInput): string | null {
  if (!finite(p.contractSize) || positionNotional(p) === null) return null;
  const places = Math.min(10, Math.max(0, p.pricePrecision ?? 2));
  return p.contractType === "inverse"
    ? `${trimmed(p.quantity)} × ${trimmed(p.contractSize)}`
    : `${trimmed(p.quantity)} × ${trimmed(p.contractSize)} × ${grouped(p.entryPrice, places)}`;
}
