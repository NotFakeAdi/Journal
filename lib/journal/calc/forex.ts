/**
 * Spot-FX calculations for any currency pair, driven by the pair's spec
 * (a tj_instruments row with asset_class "forex"). Prices are quoted as
 * QUOTE per 1 BASE (EURUSD 1.0850 = 1.0850 USD per EUR; USDJPY 155.20 =
 * 155.20 JPY per USD).
 *
 *  pips          = direction × (exit − entry) ÷ pip size            (0.0001; JPY-quoted pairs 0.01)
 *  gross (quote) = direction × (exit − entry) × lots × contract size
 *  pip value     = lots × contract size × pip size                  (in the quote currency)
 *  risk (quote)  = |entry − stop| × lots × contract size
 *
 * Conversion from the quote currency to the account currency — never fetched, never guessed:
 *  - account = quote currency (EURUSD on a USD account): no conversion;
 *  - account = base currency (USDJPY on a USD account, EURUSD on a EUR account):
 *    divide by the trade's own price — the exit price for P&L, the stop price for risk;
 *  - anything else (EURGBP on a USD account): only with a quote→account rate entered
 *    on the trade. Without one the money figures stay empty with an issue saying so
 *    (or enter the broker's P&L instead).
 */

import type { Direction } from "../constants";
import { type CalcIssue, type CalcResult, dirSign, isNum, netPnl, plannedRR, realizedR, riskPct, round, stopIsValid } from "./common";

export type ForexSpec = { baseCurrency: string; quoteCurrency: string; contractSize: number; pipSize: number };

/** The seeded default pair. Other pairs come from their own instrument rows (see forexSpecFromInstrument). */
export const EURUSD_SPEC: ForexSpec = { baseCurrency: "EUR", quoteCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 };

/** Standard pip size for a pair: 0.01 when the quote currency is JPY, else 0.0001. */
export function defaultPipSize(quoteCurrency: string): number {
  return quoteCurrency.toUpperCase() === "JPY" ? 0.01 : 0.0001;
}

/** A spec from an instrument row; a missing pip size falls back to the pair's standard one. */
export function forexSpecFromInstrument(row: { baseAsset: string; quoteCurrency: string; contractSize: number; pipSize: number | null }): ForexSpec {
  return {
    baseCurrency: row.baseAsset.toUpperCase(),
    quoteCurrency: row.quoteCurrency.toUpperCase(),
    contractSize: row.contractSize,
    pipSize: row.pipSize && row.pipSize > 0 ? row.pipSize : defaultPipSize(row.quoteCurrency),
  };
}

/** Whether a trade on this pair needs a manually entered quote→account rate to value money figures. */
export function needsQuoteRate(spec: Pick<ForexSpec, "baseCurrency" | "quoteCurrency">, accountCurrency: string): boolean {
  const a = accountCurrency.toUpperCase();
  return a !== spec.quoteCurrency.toUpperCase() && a !== spec.baseCurrency.toUpperCase();
}

/** Standard, mini and micro lots as fractions of a standard lot. */
export const LOT_SIZES = { standard: 1, mini: 0.1, micro: 0.01 } as const;

export function pips(direction: Direction, entry: number, exit: number, pipSize: number): number {
  return round((dirSign(direction) * (exit - entry)) / pipSize, 1);
}

export function quoteAmount(direction: Direction, entry: number, exit: number, lots: number, contractSize: number): number {
  return round(dirSign(direction) * (exit - entry) * lots * contractSize);
}

export function pipValueQuote(lots: number, spec: ForexSpec): number {
  return round(lots * spec.contractSize * spec.pipSize);
}

/**
 * Quote-currency amount → account currency, or null when no trustworthy rate exists.
 * `price` is the pair's own price (used when the account is in the base currency).
 */
export function quoteToAccount(
  amount: number,
  spec: ForexSpec,
  accountCurrency: string,
  price: number | null | undefined,
  manualRate?: number | null,
): { value: number; rate: number; method: string } | null {
  const account = accountCurrency.toUpperCase();
  const quote = spec.quoteCurrency.toUpperCase();
  const baseCcy = spec.baseCurrency.toUpperCase();
  if (account === quote) return { value: round(amount), rate: 1, method: "none" };
  if (account === baseCcy && isNum(price) && price > 0) {
    return { value: round(amount / price), rate: round(1 / price, 10), method: `${spec.quoteCurrency}→${spec.baseCurrency} at the trade's price` };
  }
  if (isNum(manualRate) && manualRate > 0) return { value: round(amount * manualRate), rate: manualRate, method: "rate entered with the trade" };
  return null;
}

export type ForexInput = {
  direction: Direction;
  entry: number;
  exit?: number | null;
  stop?: number | null;
  target?: number | null;
  lots: number;
  accountCurrency: string;
  balanceAtEntry?: number | null;
  commission?: number | null;
  swap?: number | null;
  otherCosts?: number | null;
  /** Quote → account currency rate, only needed when the account is in neither the base nor the quote currency. */
  quoteToAccountRate?: number | null;
  /** Broker-reported P&L before costs, in the account currency; overrides the calculation. */
  manualGross?: number | null;
  /** Initial risk entered by hand (account currency); overrides the stop-based risk. */
  manualRisk?: number | null;
};

export type ForexResult = CalcResult & { pips: number | null; pipValue: number | null };

export function calculateForex(input: ForexInput, spec: ForexSpec = EURUSD_SPEC): ForexResult {
  const issues: CalcIssue[] = [];
  const { direction, entry, lots } = input;
  if (!(entry > 0)) issues.push({ field: "entryPrice", message: "Enter the entry price." });
  if (!(lots > 0)) issues.push({ field: "quantity", message: "Enter the lot size." });

  const exit = isNum(input.exit) && input.exit > 0 ? input.exit : null;
  const convertAt = exit ?? entry;

  // Pip value in the account currency for the whole position.
  const pipValueQ = lots > 0 ? pipValueQuote(lots, spec) : null;
  const pipValue = pipValueQ === null ? null : (quoteToAccount(pipValueQ, spec, input.accountCurrency, convertAt, input.quoteToAccountRate)?.value ?? null);

  let gross: number | null = null;
  let conversion: CalcResult["conversion"] = null;
  if (isNum(input.manualGross)) {
    gross = round(input.manualGross);
  } else if (exit !== null && entry > 0 && lots > 0) {
    const converted = quoteToAccount(quoteAmount(direction, entry, exit, lots, spec.contractSize), spec, input.accountCurrency, exit, input.quoteToAccountRate);
    if (converted) {
      gross = converted.value;
      if (converted.method !== "none") conversion = { from: spec.quoteCurrency, to: input.accountCurrency.toUpperCase(), rate: converted.rate, method: converted.method };
    } else {
      issues.push({
        field: "quoteToAccountRate",
        message: `A ${spec.quoteCurrency}→${input.accountCurrency.toUpperCase()} rate is needed, or enter the broker's P&L.`,
      });
    }
  }

  let initialRisk: number | null = null;
  if (isNum(input.manualRisk) && input.manualRisk > 0) {
    initialRisk = round(input.manualRisk);
  } else if (isNum(input.stop) && entry > 0 && lots > 0) {
    if (!stopIsValid(direction, entry, input.stop)) {
      issues.push({ field: "stopLoss", message: direction === "long" ? "A long's stop must be below the entry." : "A short's stop must be above the entry." });
    } else {
      // Risk is valued at the stop price (where the loss would be realized).
      initialRisk = quoteToAccount(Math.abs(entry - input.stop) * lots * spec.contractSize, spec, input.accountCurrency, input.stop, input.quoteToAccountRate)?.value ?? null;
      if (initialRisk === null && !issues.some((i) => i.field === "quoteToAccountRate")) {
        issues.push({
          field: "quoteToAccountRate",
          severity: "info",
          message: `Risk and R stay empty until a ${spec.quoteCurrency}→${input.accountCurrency.toUpperCase()} rate is entered.`,
        });
      }
    }
  }

  const net = gross === null ? null : netPnl(gross, { commission: input.commission, financing: input.swap, otherCosts: input.otherCosts });
  return {
    pips: exit !== null && entry > 0 ? pips(direction, entry, exit, spec.pipSize) : null,
    pipValue,
    gross,
    net,
    initialRisk,
    riskPct: riskPct(initialRisk, input.balanceAtEntry),
    plannedRR: entry > 0 ? plannedRR(entry, input.stop, input.target) : null,
    realizedR: realizedR(net, initialRisk),
    conversion,
    issues,
  };
}
