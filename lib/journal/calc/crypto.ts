/**
 * Crypto calculations, driven by each instrument's own specification.
 * Nothing here borrows Forex pips or lot sizes.
 *
 * Linear contracts (CFDs, USDT/USDC-margined perpetuals and futures, spot):
 *   P&L (settlement = quote)  = direction × (exit − entry) × quantity × contract size
 *   notional at price p        = p × quantity × contract size
 * Inverse contracts (coin-margined perpetuals and futures, e.g. BTCUSD inverse):
 *   P&L (settlement = base)   = direction × quantity × contract size × (1/entry − 1/exit)
 *   notional (quote)           = quantity × contract size   (contract size = quote value per contract)
 *
 * Fees: entered amounts win; otherwise maker/taker rate × notional at each fill, when
 * the instrument has rates. Funding (perpetuals) is entered as a signed total.
 * Margin = notional ÷ leverage, shown for reference only: leverage never changes the
 * position size, the risk or the P&L. Liquidation prices are never estimated.
 *
 * Settlement → account currency: same currency, no conversion; inverse settled in
 * the base asset with an account in the quote currency, converted at the exit price
 * (disclosed); otherwise only with a rate you enter.
 */

import type { ContractType, CryptoMarketType, Direction } from "../constants";
import { type CalcIssue, type CalcResult, dirSign, isNum, netPnl, plannedRR, realizedR, riskPct, round, stopIsValid } from "./common";

export type CryptoSpec = {
  marketType: CryptoMarketType;
  contractType: ContractType;
  baseAsset: string;
  quoteCurrency: string;
  settlementCurrency: string;
  contractSize: number;
  makerFeeRate?: number | null;
  takerFeeRate?: number | null;
};

export function settlementPnl(spec: CryptoSpec, direction: Direction, entry: number, exit: number, quantity: number): number {
  const d = dirSign(direction);
  // Unrounded: rounding here would be magnified by the conversion at the exit price.
  if (spec.contractType === "inverse") return d * quantity * spec.contractSize * (1 / entry - 1 / exit);
  return d * (exit - entry) * quantity * spec.contractSize;
}

/** Position value in the quote currency at `price`. */
export function notional(spec: CryptoSpec, price: number, quantity: number): number {
  return spec.contractType === "inverse" ? round(quantity * spec.contractSize) : round(price * quantity * spec.contractSize);
}

/** Fee for one fill, in the settlement currency, from a rate (fraction of notional). */
export function feeFromRate(spec: CryptoSpec, price: number, quantity: number, rate: number): number {
  const valueQuote = notional(spec, price, quantity);
  // Inverse contracts charge fees in the base asset.
  return spec.contractType === "inverse" ? round((valueQuote / price) * rate, 10) : round(valueQuote * rate, 10);
}

/** Dollar stablecoins taken at par against a USD account (a rate entered with the trade still wins). */
export const USD_STABLECOINS = new Set(["USDT", "USDC", "FDUSD", "USDE", "DAI", "PYUSD"]);

export function settlementToAccount(
  amount: number,
  spec: CryptoSpec,
  accountCurrency: string,
  price: number | null | undefined,
  manualRate?: number | null,
): { value: number; rate: number; method: string } | null {
  const account = accountCurrency.toUpperCase();
  const settlement = spec.settlementCurrency.toUpperCase();
  if (account === settlement) return { value: round(amount), rate: 1, method: "none" };
  if (isNum(manualRate) && manualRate > 0) return { value: round(amount * manualRate), rate: manualRate, method: "rate entered with the trade" };
  // Prop firms run USD accounts on USDT/USDC-margined pairs and count the stablecoin as a dollar.
  if (account === "USD" && USD_STABLECOINS.has(settlement)) return { value: round(amount), rate: 1, method: `${settlement} counted as 1 USD` };
  if (settlement === spec.baseAsset.toUpperCase() && account === spec.quoteCurrency.toUpperCase() && isNum(price) && price > 0) {
    return { value: round(amount * price), rate: price, method: `${settlement}→${account} at the trade's exit price` };
  }
  return null;
}

function feeConversionIssue(spec: CryptoSpec, accountCurrency: string): CalcIssue {
  const from = spec.settlementCurrency.toUpperCase();
  const to = accountCurrency.toUpperCase();
  return { field: "fees", message: `The fees from the instrument's rates are in ${from}. Enter a ${from}→${to} rate, or enter the fees in ${to}.` };
}

export type CryptoFeeInput = {
  /** One entered total (account currency); recorded as taker fees. */
  fees?: number | null;
  makerFees?: number | null;
  takerFees?: number | null;
  entryLiquidity?: "maker" | "taker";
  exitLiquidity?: "maker" | "taker";
  settlementToAccountRate?: number | null;
  /** Sum of the fills' own fees (account currency). */
  fillFees?: number | null;
};

export type CryptoFees = {
  /** Everything charged: maker + taker + fill fees. This is the trade's commission. */
  total: number;
  /** Entered or rate-estimated breakdown, without the fill fees. */
  makerFees: number;
  takerFees: number;
  fillFees: number;
  source: "entered" | "fills" | "rates" | "none";
  issues: CalcIssue[];
};

/**
 * The fees a crypto trade pays, in the account currency. Shared by the server
 * and the form so the preview equals what is saved.
 *
 *  - Entered maker/taker amounts win, else one entered total (recorded as taker).
 *  - Fill fees are added on top of entered fees (they are separate charges, e.g.
 *    per-execution fees the total did not include).
 *  - With fill fees and nothing entered, the fill fees are the fees: the rates
 *    are not used as well, which would count the same fees twice.
 *  - Otherwise fees are estimated from the instrument's maker/taker rates. Rate
 *    fees that cannot be converted to the account currency are never taken as
 *    zero: a blocking issue asks for a rate or for fees in the account currency.
 */
export function resolveCryptoFees(
  spec: CryptoSpec,
  input: CryptoFeeInput,
  accountCurrency: string,
  entry: number,
  exit: number | null,
  quantity: number,
): CryptoFees {
  const fillFees = round(isNum(input.fillFees) ? input.fillFees : 0);
  const done = (maker: number, taker: number, source: CryptoFees["source"], issues: CalcIssue[] = []): CryptoFees => ({
    total: round(maker + taker + fillFees, 8),
    makerFees: round(maker, 8),
    takerFees: round(taker, 8),
    fillFees,
    source,
    issues,
  });
  if (isNum(input.makerFees) || isNum(input.takerFees)) return done(input.makerFees ?? 0, input.takerFees ?? 0, "entered");
  if (isNum(input.fees)) return done(0, input.fees, "entered");
  if (fillFees !== 0) return done(0, 0, "fills");

  const entryRate = input.entryLiquidity === "maker" ? spec.makerFeeRate : spec.takerFeeRate;
  const exitRate = input.exitLiquidity === "maker" ? spec.makerFeeRate : spec.takerFeeRate;
  let makerSettlement = 0;
  let takerSettlement = 0;
  if (isNum(entryRate) && entry > 0 && quantity > 0) {
    const amt = feeFromRate(spec, entry, quantity, entryRate);
    if (input.entryLiquidity === "maker") makerSettlement += amt;
    else takerSettlement += amt;
  }
  if (exit !== null && isNum(exitRate) && quantity > 0) {
    const amt = feeFromRate(spec, exit, quantity, exitRate);
    if (input.exitLiquidity === "maker") makerSettlement += amt;
    else takerSettlement += amt;
  }
  if (!makerSettlement && !takerSettlement) return done(0, 0, "none");
  const price = exit ?? entry;
  const makerConv = makerSettlement ? settlementToAccount(makerSettlement, spec, accountCurrency, price, input.settlementToAccountRate) : null;
  const takerConv = takerSettlement ? settlementToAccount(takerSettlement, spec, accountCurrency, price, input.settlementToAccountRate) : null;
  if ((makerSettlement && !makerConv) || (takerSettlement && !takerConv)) return done(0, 0, "rates", [feeConversionIssue(spec, accountCurrency)]);
  return done(makerConv?.value ?? 0, takerConv?.value ?? 0, "rates");
}

export type CryptoInput = {
  direction: Direction;
  entry: number;
  exit?: number | null;
  stop?: number | null;
  target?: number | null;
  quantity: number;
  accountCurrency: string;
  balanceAtEntry?: number | null;
  leverage?: number | null;
  /** Fees in the account currency (positive). When omitted, estimated from the instrument's rates. */
  fees?: number | null;
  /** Which side of the book each fill took, for rate-based fee estimates. */
  entryLiquidity?: "maker" | "taker";
  exitLiquidity?: "maker" | "taker";
  /** Funding total, signed (+ received / − paid), in the account currency. */
  funding?: number | null;
  otherCosts?: number | null;
  settlementToAccountRate?: number | null;
  manualGross?: number | null;
  manualRisk?: number | null;
};

export type CryptoResult = CalcResult & {
  notional: number | null;
  marginUsed: number | null;
  /** Fees used in the net figure, and where they came from. */
  fees: number;
  feeSource: "entered" | "rates" | "none";
};

export function calculateCrypto(input: CryptoInput, spec: CryptoSpec): CryptoResult {
  const issues: CalcIssue[] = [];
  const { direction, entry, quantity } = input;
  if (!(entry > 0)) issues.push({ field: "entryPrice", message: "Enter the entry price." });
  if (!(quantity > 0)) issues.push({ field: "quantity", message: "Enter the position size." });
  if (spec.marketType === "spot" && direction === "short") {
    issues.push({ field: "direction", message: "Spot positions can only be long. Use a CFD, perpetual or futures instrument to short." });
  }
  if (!(spec.contractSize > 0)) issues.push({ field: "contractSize", message: "The instrument needs a contract size." });

  const exit = isNum(input.exit) && input.exit > 0 ? input.exit : null;
  const ok = entry > 0 && quantity > 0 && spec.contractSize > 0;
  const value = ok ? notional(spec, entry, quantity) : null;
  const marginUsed = value !== null && isNum(input.leverage) && input.leverage > 0 ? round(value / input.leverage, 2) : null;

  let gross: number | null = null;
  let conversion: CalcResult["conversion"] = null;
  if (isNum(input.manualGross)) {
    gross = round(input.manualGross);
  } else if (ok && exit !== null) {
    const converted = settlementToAccount(settlementPnl(spec, direction, entry, exit, quantity), spec, input.accountCurrency, exit, input.settlementToAccountRate);
    if (converted) {
      gross = converted.value;
      if (converted.method !== "none") conversion = { from: spec.settlementCurrency.toUpperCase(), to: input.accountCurrency.toUpperCase(), rate: converted.rate, method: converted.method };
    } else {
      issues.push({ field: "settlementToAccountRate", message: `A ${spec.settlementCurrency}→${input.accountCurrency.toUpperCase()} rate is needed, or enter the P&L by hand.` });
    }
  }

  // Fees: entered, else estimated from the instrument's maker/taker rates.
  let fees = 0;
  let feeSource: CryptoResult["feeSource"] = "none";
  if (isNum(input.fees)) {
    fees = round(input.fees);
    feeSource = "entered";
  } else if (ok) {
    const rateFor = (side: "maker" | "taker" | undefined) => (side === "maker" ? spec.makerFeeRate : spec.takerFeeRate);
    const entryRate = rateFor(input.entryLiquidity ?? "taker");
    const exitRate = rateFor(input.exitLiquidity ?? "taker");
    if (isNum(entryRate) || isNum(exitRate)) {
      let settlementFees = isNum(entryRate) ? feeFromRate(spec, entry, quantity, entryRate) : 0;
      if (exit !== null && isNum(exitRate)) settlementFees += feeFromRate(spec, exit, quantity, exitRate);
      const converted = settlementToAccount(settlementFees, spec, input.accountCurrency, exit ?? entry, input.settlementToAccountRate);
      if (converted) {
        fees = round(converted.value, 8);
        feeSource = "rates";
      } else if (settlementFees) {
        // Never count fees that can't be valued as zero.
        issues.push(feeConversionIssue(spec, input.accountCurrency));
      }
    }
  }

  let initialRisk: number | null = null;
  if (isNum(input.manualRisk) && input.manualRisk > 0) {
    initialRisk = round(input.manualRisk);
  } else if (ok && isNum(input.stop)) {
    if (!stopIsValid(direction, entry, input.stop)) {
      issues.push({ field: "stopLoss", message: direction === "long" ? "A long's stop must be below the entry." : "A short's stop must be above the entry." });
    } else {
      const lossAtStop = Math.abs(settlementPnl(spec, direction, entry, input.stop, quantity));
      initialRisk = settlementToAccount(lossAtStop, spec, input.accountCurrency, input.stop, input.settlementToAccountRate)?.value ?? null;
      if (initialRisk === null && !issues.some((i) => i.field === "settlementToAccountRate")) {
        issues.push({
          field: "settlementToAccountRate",
          severity: "info",
          message: `Risk and R stay empty until a ${spec.settlementCurrency.toUpperCase()}→${input.accountCurrency.toUpperCase()} rate is entered.`,
        });
      }
    }
  }

  const net = gross === null ? null : netPnl(gross, { commission: fees, financing: input.funding, otherCosts: input.otherCosts });
  return {
    notional: value,
    marginUsed,
    fees,
    feeSource,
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

const KNOWN_QUOTES = ["USDT", "USDC", "FDUSD", "USD", "EUR", "BTC", "ETH"];

/**
 * Splits a typed pair ("ETHUSD", "eth/usdt", "SOL-USD", "XRP") into base and
 * quote. With no recognisable quote, the account currency is used.
 */
export function guessCryptoPair(input: string, fallbackQuote = "USD"): { symbol: string; baseAsset: string; quoteCurrency: string } | null {
  const raw = input.trim().toUpperCase().replace(/\.P$|-PERP$|PERP$/, "");
  const parts = raw.split(/[\s/:_-]+/).filter(Boolean);
  let base: string;
  let quote: string;
  if (parts.length >= 2) {
    [base, quote] = parts;
  } else {
    const joined = parts[0] ?? "";
    const q = KNOWN_QUOTES.find((k) => joined.length > k.length && joined.endsWith(k));
    base = q ? joined.slice(0, -q.length) : joined;
    quote = q ?? fallbackQuote.toUpperCase();
  }
  if (!/^[A-Z0-9]{1,15}$/.test(base) || !/^[A-Z0-9]{2,10}$/.test(quote)) return null;
  return { symbol: `${base}${quote}`, baseAsset: base, quoteCurrency: quote };
}
