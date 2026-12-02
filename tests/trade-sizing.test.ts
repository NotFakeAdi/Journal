import { describe, expect, it } from "vitest";
import {
  contractSizeWarning,
  detectRiskSize,
  detectSizeUnit,
  isMoneyToken,
  marginFor,
  quantityToQuote,
  quoteAmountFor,
  quoteToQuantity,
  riskAmountFor,
  riskAmountText,
  riskAtStop,
  riskToQuantity,
  roundingMatters,
  sizeTokens,
  sizeUnitLabel,
  sizingNeedsPrice,
  type RiskSizing,
  type SizingSpec,
} from "@/lib/journal/calc/sizing";
import { calculateCrypto, type CryptoSpec } from "@/lib/journal/calc/crypto";
import { calculateForex, type ForexSpec } from "@/lib/journal/calc/forex";

/*
 * Every expected figure below is worked by hand from the formulas:
 *   linear:  quantity = amount ÷ (price × contract size)
 *   inverse: contracts = amount ÷ contract size
 *   forex:   lots = amount ÷ (price × contract size)
 */

const BTC_LINEAR: SizingSpec = { kind: "linear", contractSize: 1, quantityPrecision: 6, quoteCurrency: "USD", unitLabel: "BTC" };
const BTC_INVERSE: SizingSpec = { kind: "inverse", contractSize: 100, quantityPrecision: 0, quoteCurrency: "USD", unitLabel: "contracts" };
const EURUSD: SizingSpec = { kind: "forex", contractSize: 100_000, quantityPrecision: 2, quoteCurrency: "USD", unitLabel: "lots" };
const USDJPY: SizingSpec = { kind: "forex", contractSize: 100_000, quantityPrecision: 2, quoteCurrency: "JPY", unitLabel: "lots" };

function ok(r: ReturnType<typeof quoteToQuantity>) {
  if (!r.ok) throw new Error(`expected a conversion, got ${r.reason}`);
  return r;
}

describe("quote amount → quantity", () => {
  it("linear: the owner's 654.91 USD at 59,288.1 is 0.011046 BTC", () => {
    // 654.91 ÷ 59,288.1 = 0.0110462302… → 6 places: 0.011046, worth 0.011046 × 59,288.1 = 654.8963526.
    const r = ok(quoteToQuantity(BTC_LINEAR, 654.91, 59_288.1));
    expect(r.raw).toBeCloseTo(0.01104623, 8);
    expect(r.quantity).toBe(0.011046);
    expect(r.value).toBeCloseTo(654.8963526, 7);
    expect(r.difference).toBeCloseTo(-0.0136474, 7);
    expect(r.rounded).toBe(true);
    expect(roundingMatters(r)).toBe(true); // more than half a cent
    expect(Math.abs(r.differencePct)).toBeLessThan(0.01);
  });

  it("linear: coarser precision rounds harder and reports the cost", () => {
    // 3 places: 0.011 BTC = 652.1691 USD, 2.7409 less than typed (0.4185 %).
    const r = ok(quoteToQuantity({ ...BTC_LINEAR, quantityPrecision: 3 }, 654.91, 59_288.1));
    expect(r.quantity).toBe(0.011);
    expect(r.value).toBeCloseTo(652.1691, 6);
    expect(r.difference).toBeCloseTo(-2.7409, 6);
    expect(r.differencePct).toBeCloseTo(-0.41852, 4);
  });

  it("linear: the contract size divides in (0.01 BTC per contract → 1.104623 contracts)", () => {
    // 654.91 ÷ (59,288.1 × 0.01) = 654.91 ÷ 592.881 = 1.1046230…
    const r = ok(quoteToQuantity({ ...BTC_LINEAR, contractSize: 0.01, unitLabel: "contracts" }, 654.91, 59_288.1));
    expect(r.quantity).toBe(1.104623);
  });

  it("an exact conversion is not 'rounded'", () => {
    // 5,928.81 ÷ 59,288.1 = 0.1 exactly.
    const r = ok(quoteToQuantity(BTC_LINEAR, 5_928.81, 59_288.1));
    expect(r.quantity).toBe(0.1);
    expect(r.rounded).toBe(false);
    expect(roundingMatters(r)).toBe(false);
  });

  it("inverse: contracts = amount ÷ USD per contract, no price needed", () => {
    // 1,000 ÷ 100 = 10 contracts.
    expect(ok(quoteToQuantity(BTC_INVERSE, 1_000, null)).quantity).toBe(10);
    // 1,050 ÷ 100 = 10.5 → whole contracts: 11, worth 1,100 (+50, +4.76 %).
    const r = ok(quoteToQuantity(BTC_INVERSE, 1_050, 60_000));
    expect(r.quantity).toBe(11);
    expect(r.value).toBe(1_100);
    expect(r.difference).toBe(50);
    expect(r.differencePct).toBeCloseTo(4.761905, 5);
    expect(sizingNeedsPrice("inverse")).toBe(false);
  });

  it("forex: lots = amount ÷ (price × 100,000)", () => {
    // 54,250 ÷ (1.085 × 100,000) = 54,250 ÷ 108,500 = 0.5 lots.
    expect(ok(quoteToQuantity(EURUSD, 54_250, 1.085)).quantity).toBe(0.5);
    // 15,000,000 JPY ÷ (150 × 100,000) = 1 lot.
    expect(ok(quoteToQuantity(USDJPY, 15_000_000, 150)).quantity).toBe(1);
  });

  it("needs the price for linear and forex sizes", () => {
    expect(quoteToQuantity(BTC_LINEAR, 654.91, null)).toEqual({ ok: false, reason: "price" });
    expect(quoteToQuantity(EURUSD, 1000, 0)).toEqual({ ok: false, reason: "price" });
    expect(sizingNeedsPrice("linear")).toBe(true);
  });

  it("rejects a non-positive amount and a missing contract size", () => {
    expect(quoteToQuantity(BTC_LINEAR, 0, 100)).toEqual({ ok: false, reason: "amount" });
    expect(quoteToQuantity(BTC_LINEAR, -5, 100)).toEqual({ ok: false, reason: "amount" });
    expect(quoteToQuantity({ ...BTC_LINEAR, contractSize: 0 }, 5, 100)).toEqual({ ok: false, reason: "contractSize" });
  });

  it("says when the amount is below the smallest size the precision records", () => {
    // 0.50 ÷ 59,288.1 = 0.0000084 → 4 places: 0. The minimum, 0.0001 BTC, is worth 5.92881 USD.
    const r = quoteToQuantity({ ...BTC_LINEAR, quantityPrecision: 4 }, 0.5, 59_288.1);
    expect(r.ok).toBe(false);
    if (r.ok || r.reason !== "tooSmall") throw new Error("expected tooSmall");
    expect(r.minimum).toBe(0.0001);
    expect(r.minimumValue).toBeCloseTo(5.92881, 6);
  });
});

describe("quantity → quote amount", () => {
  it("values a quantity per contract type", () => {
    expect(quantityToQuote(BTC_LINEAR, 0.011, 59_288.1)).toBeCloseTo(652.1691, 6);
    expect(quantityToQuote(BTC_INVERSE, 10, null)).toBe(1_000);
    expect(quantityToQuote(EURUSD, 0.5, 1.085)).toBeCloseTo(54_250, 6);
    expect(quantityToQuote(BTC_LINEAR, 0.011, null)).toBeNull();
    expect(quantityToQuote(BTC_LINEAR, 0, 100)).toBeNull();
  });

  it("switching units never changes the size: the fewest decimals that convert back", () => {
    // 0.011 BTC = 652.1691 USD → "652.17", and 652.17 ÷ 59,288.1 = 0.01100002 → 0.011000 ✓.
    expect(quoteAmountFor(BTC_LINEAR, 0.011, 59_288.1)).toBe("652.17");
    // 8 places: 0.00000123 BTC = 0.072924363 USD; 2 decimals (0.07) would convert to 0.00000118, so more are used.
    const fine = { ...BTC_LINEAR, quantityPrecision: 8 };
    const text = quoteAmountFor(fine, 0.00000123, 59_288.1) as string;
    expect(ok(quoteToQuantity(fine, Number(text), 59_288.1)).quantity).toBe(0.00000123);
    expect(text.split(".")[1].length).toBeGreaterThan(2);
    expect(quoteAmountFor(BTC_LINEAR, 0.011, null)).toBeNull();
  });

  it("margin = notional ÷ leverage", () => {
    // 654.91 at 10× = 65.491.
    expect(marginFor(654.91, 10)).toBeCloseTo(65.491, 9);
    expect(marginFor(654.91, null)).toBeNull();
    expect(marginFor(null, 10)).toBeNull();
  });
});

describe("unit words", () => {
  const btcCoins = sizeTokens({ assetClass: "crypto", baseAsset: "BTC", quoteCurrency: "USD", quantityUnit: "coins" });
  const btcContracts = sizeTokens({ assetClass: "crypto", baseAsset: "BTC", quoteCurrency: "USD", quantityUnit: "contracts" });
  const ethUsdt = sizeTokens({ assetClass: "crypto", baseAsset: "ETH", quoteCurrency: "USDT", quantityUnit: "coins" });
  const eurusd = sizeTokens({ assetClass: "forex", baseAsset: "EUR", quoteCurrency: "USD", quantityUnit: "lots" });
  const eurgbp = sizeTokens({ assetClass: "forex", baseAsset: "EUR", quoteCurrency: "GBP", quantityUnit: "lots" });

  it("reads money in the quote currency", () => {
    expect(detectSizeUnit("$654.91", btcCoins)).toMatchObject({ unit: "quote", amount: "654.91", token: "$" });
    expect(detectSizeUnit("654.91 usd", btcCoins)).toMatchObject({ unit: "quote", amount: "654.91" });
    expect(detectSizeUnit("654.91$", btcCoins)).toMatchObject({ unit: "quote", amount: "654.91" });
    expect(detectSizeUnit("654.91USD", btcCoins)).toMatchObject({ unit: "quote", amount: "654.91" });
    expect(detectSizeUnit("$1,250", btcCoins)).toMatchObject({ unit: "quote", amount: "1,250" });
    // A lone sign switches the unit before the digits are typed.
    expect(detectSizeUnit("$", btcCoins)).toMatchObject({ unit: "quote", amount: "" });
    // Dollar stablecoins count as dollars.
    expect(detectSizeUnit("$100", ethUsdt)).toMatchObject({ unit: "quote", amount: "100" });
    expect(detectSizeUnit("100 usdt", ethUsdt)).toMatchObject({ unit: "quote" });
    expect(detectSizeUnit("£500", eurgbp)).toMatchObject({ unit: "quote", amount: "500" });
  });

  it("reads the instrument's unit", () => {
    expect(detectSizeUnit("0.011 btc", btcCoins)).toMatchObject({ unit: "base", amount: "0.011" });
    expect(detectSizeUnit("0.011 BTC", btcCoins)).toMatchObject({ unit: "base", amount: "0.011" });
    expect(detectSizeUnit("3 contracts", btcContracts)).toMatchObject({ unit: "base", amount: "3" });
    expect(detectSizeUnit("0.5 lots", eurusd)).toMatchObject({ unit: "base", amount: "0.5" });
  });

  it("leaves plain numbers and half-typed words alone, and names a unit that doesn't fit", () => {
    expect(detectSizeUnit("654.91", btcCoins)).toEqual({ unit: null, amount: "654.91" });
    expect(detectSizeUnit("654.91 us", btcCoins)).toMatchObject({ unit: null, unknown: "us" });
    expect(detectSizeUnit("654.91 eur", btcCoins)).toMatchObject({ unit: null, unknown: "eur" });
    // On a contracts instrument, "btc" is not a contract.
    expect(detectSizeUnit("0.011 btc", btcContracts)).toMatchObject({ unit: null, unknown: "btc" });
    // In Forex, "eur" would be units of currency, not lots.
    expect(detectSizeUnit("1000 eur", eurusd)).toMatchObject({ unit: null, unknown: "eur" });
    // Two different units at once: neither.
    expect(detectSizeUnit("$5 btc", btcCoins)).toEqual({ unit: null, amount: "$5 btc" });
  });

  it("labels the unit", () => {
    expect(sizeUnitLabel("crypto", "coins", "btc")).toBe("BTC");
    expect(sizeUnitLabel("crypto", "contracts", "BTC")).toBe("contracts");
    expect(sizeUnitLabel("forex", "lots", "EUR")).toBe("lots");
  });
});

describe("contract size sanity check", () => {
  it("flags coins with a contract size other than 1, saying by how much", () => {
    // The owner's BTCUSD perpetual: 0.01 in coins made margin and risk 100× too small.
    const w = contractSizeWarning({ symbol: "BTCUSD", baseAsset: "BTC", quantityUnit: "coins", contractSize: 0.01 });
    expect(w).toMatch(/BTCUSD is set up with a contract size of 0\.01/);
    expect(w).toMatch(/100× too small/);
    expect(contractSizeWarning({ symbol: "X", baseAsset: "X", quantityUnit: "coins", contractSize: 10 })).toMatch(/10× too large/);
    expect(contractSizeWarning({ symbol: "X", baseAsset: "X", quantityUnit: "coins", contractSize: 0.01 }, true)).toMatch(/entered on this trade/);
  });

  it("accepts 1 coin per contract and any contract size counted in contracts", () => {
    expect(contractSizeWarning({ symbol: "BTCUSD", baseAsset: "BTC", quantityUnit: "coins", contractSize: 1 })).toBeNull();
    expect(contractSizeWarning({ symbol: "BTCUSD", baseAsset: "BTC", quantityUnit: "contracts", contractSize: 0.01 })).toBeNull();
    expect(contractSizeWarning({ symbol: "BTCUSD", baseAsset: "BTC", quantityUnit: "coins", contractSize: 0 })).toBeNull();
  });
});

/* ------------------------------ size from risk ------------------------------ */
/*
 * Hand-worked, valued like the engines value risk (the loss at the stop, in the
 * account currency, converted at the stop price), then rounded DOWN:
 *   linear / Forex: quantity  = risk ÷ (|entry − stop| × contract size) [÷ conversion]
 *   inverse:        contracts = risk ÷ (contract size × |1/stop − 1/entry|) [× stop when the account is in the quote currency]
 */

const BTC_PERP: CryptoSpec = { marketType: "perpetual", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "USD", contractSize: 1 };
const BTC_INV: CryptoSpec = { marketType: "perpetual", contractType: "inverse", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "BTC", contractSize: 100 };
const EURUSD_FX: ForexSpec = { baseCurrency: "EUR", quoteCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 };
const USDJPY_FX: ForexSpec = { baseCurrency: "USD", quoteCurrency: "JPY", contractSize: 100_000, pipSize: 0.01 };
const EURGBP_FX: ForexSpec = { baseCurrency: "EUR", quoteCurrency: "GBP", contractSize: 100_000, pipSize: 0.0001 };

const btcRisk = (patch: Partial<RiskSizing> = {}): RiskSizing => ({
  engine: { assetClass: "crypto", spec: BTC_PERP },
  quantityPrecision: 6,
  direction: "long",
  entry: 59_235.47,
  stop: 57_600,
  accountCurrency: "USD",
  ...patch,
});

function sized(r: ReturnType<typeof riskToQuantity>) {
  if (!r.ok) throw new Error(`expected a size, got ${r.reason}`);
  return r;
}

describe("size from risk", () => {
  it("linear BTC: 20 USD between 59,235.47 and 57,600 is 0.012228 BTC (rounded down)", () => {
    // |59,235.47 − 57,600| = 1,635.47 USD per BTC; 20 ÷ 1,635.47 = 0.0122289006…
    // 6 places, rounded down: 0.012228 (0.012229 would risk 20.00016 > 20). Risk: 0.012228 × 1,635.47 = 19.99852716.
    const r = sized(riskToQuantity(btcRisk(), 20));
    expect(r.raw).toBeCloseTo(0.0122289006, 9);
    expect(r.quantity).toBe(0.012228);
    expect(r.risk).toBeCloseTo(19.99852716, 8);
    expect(r.risk).toBeLessThanOrEqual(20);
    expect(r.shortfall).toBeCloseTo(0.00147284, 8);
    expect(r.rounded).toBe(true);
    expect(r.conversion).toBeNull();
    // The engine's own stop risk for that size is the same figure.
    const engine = calculateCrypto({ direction: "long", entry: 59_235.47, stop: 57_600, quantity: r.quantity, accountCurrency: "USD" }, BTC_PERP);
    expect(engine.initialRisk).toBe(r.risk);
    expect(riskAtStop(btcRisk(), 0.012229)).toBeGreaterThan(20);
  });

  it("a short sizes from a stop above the entry", () => {
    // |60,000 − 61,000| = 1,000 USD per BTC; 25 ÷ 1,000 = 0.025 exactly.
    const r = sized(riskToQuantity(btcRisk({ direction: "short", entry: 60_000, stop: 61_000 }), 25));
    expect(r.quantity).toBe(0.025);
    expect(r.risk).toBe(25);
    expect(r.rounded).toBe(false);
  });

  it("EURUSD on a USD account: 50 USD over 50 pips is 0.10 lots", () => {
    // |1.1000 − 1.0950| × 100,000 = 500 USD per lot; 50 ÷ 500 = 0.1. Binary noise (1.1 − 1.095 = 0.00500000000000012)
    // must not push it down to 0.09.
    const s: RiskSizing = { engine: { assetClass: "forex", spec: EURUSD_FX }, quantityPrecision: 2, direction: "long", entry: 1.1, stop: 1.095, accountCurrency: "USD" };
    const r = sized(riskToQuantity(s, 50));
    expect(r.quantity).toBe(0.1);
    expect(r.risk).toBe(50);
    expect(r.conversion).toBeNull();
    expect(calculateForex({ direction: "long", entry: 1.1, stop: 1.095, lots: 0.1, accountCurrency: "USD" }, EURUSD_FX).initialRisk).toBe(50);
  });

  it("USDJPY on a USD account: the JPY loss is valued at the stop", () => {
    // |155.20 − 154.70| × 100,000 = 50,000 JPY per lot; at the stop: 50,000 ÷ 154.70 = 323.2062 USD per lot.
    // 50 ÷ 323.2062 = 0.1547 → 0.15 lots, risking 0.15 × 50,000 ÷ 154.70 = 7,500 ÷ 154.70 = 48.48093084 USD.
    const s: RiskSizing = { engine: { assetClass: "forex", spec: USDJPY_FX }, quantityPrecision: 2, direction: "long", entry: 155.2, stop: 154.7, accountCurrency: "USD" };
    const r = sized(riskToQuantity(s, 50));
    expect(r.raw).toBeCloseTo(0.1547, 6);
    expect(r.quantity).toBe(0.15);
    expect(r.risk).toBeCloseTo(48.48093084, 7);
    expect(r.shortfallPct).toBeCloseTo(3.03814, 4);
    expect(r.conversion).toMatchObject({ from: "JPY", to: "USD" });
    expect(calculateForex({ direction: "long", entry: 155.2, stop: 154.7, lots: 0.15, accountCurrency: "USD" }, USDJPY_FX).initialRisk).toBe(r.risk);
    // Valued at the stop, not the entry: at the entry it would be 7,500 ÷ 155.20 = 48.3247.
    expect(r.risk).not.toBeCloseTo(7_500 / 155.2, 3);
  });

  it("a pair in neither account currency needs the quote→account rate", () => {
    const s: RiskSizing = { engine: { assetClass: "forex", spec: EURGBP_FX }, quantityPrecision: 2, direction: "long", entry: 0.85, stop: 0.845, accountCurrency: "USD" };
    expect(riskToQuantity(s, 50)).toEqual({ ok: false, reason: "rate", from: "GBP", to: "USD" });
    // With 1 GBP = 1.25 USD: 0.005 × 100,000 = 500 GBP = 625 USD per lot; 50 ÷ 625 = 0.08 lots.
    const r = sized(riskToQuantity({ ...s, engine: { ...s.engine, rate: 1.25 } as RiskSizing["engine"] }, 50));
    expect(r.quantity).toBe(0.08);
    expect(r.risk).toBe(50);
  });

  it("inverse on a USD account: contracts = risk ÷ (contract size × |1/stop − 1/entry|), the BTC loss at the stop price", () => {
    // 100 × |1/57,600 − 1/59,235.47| = 0.0000479334 BTC per contract; × 57,600 = 2.760964 USD per contract.
    // 25 ÷ 2.760964 = 9.0548 → 9 contracts, risking 24.848676 USD.
    const s = btcRisk({ engine: { assetClass: "crypto", spec: BTC_INV }, quantityPrecision: 0 });
    const r = sized(riskToQuantity(s, 25));
    expect(r.raw).toBeCloseTo(9.0548084, 6);
    expect(r.quantity).toBe(9);
    expect(r.risk).toBeCloseTo(24.84867597, 7);
    expect(r.conversion).toMatchObject({ from: "BTC", to: "USD", rate: 57_600 });
    const engine = calculateCrypto({ direction: "long", entry: 59_235.47, stop: 57_600, quantity: 9, accountCurrency: "USD" }, BTC_INV);
    expect(engine.initialRisk).toBe(r.risk);
  });

  it("inverse on a BTC account: the risk stays in BTC", () => {
    // 0.0005 BTC ÷ 0.0000479334 BTC per contract = 10.43 → 10 contracts, risking 0.00047933 BTC.
    const s = btcRisk({ engine: { assetClass: "crypto", spec: BTC_INV }, quantityPrecision: 0, accountCurrency: "BTC" });
    const r = sized(riskToQuantity(s, 0.0005));
    expect(r.quantity).toBe(10);
    expect(r.risk).toBeCloseTo(0.00047933, 8);
    expect(r.conversion).toBeNull();
  });

  it("explains what's missing: entry, stop, or both", () => {
    expect(riskToQuantity(btcRisk({ stop: null }), 20)).toEqual({ ok: false, reason: "stop" });
    expect(riskToQuantity(btcRisk({ entry: null }), 20)).toEqual({ ok: false, reason: "entry" });
    expect(riskToQuantity(btcRisk({ entry: null, stop: undefined }), 20)).toEqual({ ok: false, reason: "entryAndStop" });
    expect(riskToQuantity(btcRisk(), 0)).toEqual({ ok: false, reason: "amount" });
  });

  it("a stop on the wrong side can't size a position", () => {
    expect(riskToQuantity(btcRisk({ stop: 60_000 }), 20)).toEqual({ ok: false, reason: "stopSide" });
    expect(riskToQuantity(btcRisk({ stop: 59_235.47 }), 20)).toEqual({ ok: false, reason: "stopSide" });
    expect(riskAtStop(btcRisk({ stop: 60_000 }), 0.01)).toBeNull();
  });

  it("a risk below the smallest size's risk says so", () => {
    // 4 places: the minimum, 0.0001 BTC, risks 0.163547 USD at this stop.
    const r = riskToQuantity(btcRisk({ quantityPrecision: 4 }), 0.1);
    if (r.ok || r.reason !== "tooSmall") throw new Error("expected tooSmall");
    expect(r.minimum).toBe(0.0001);
    expect(r.minimumRisk).toBeCloseTo(0.163547, 6);
  });

  it("switching a size to Risk shows a risk that sizes back to the same quantity", () => {
    // 0.012228 BTC risks 19.99852716; "20" sizes back to 0.012228.
    expect(riskAmountFor(btcRisk(), 0.012228)).toBe("20");
    const fx: RiskSizing = { engine: { assetClass: "forex", spec: USDJPY_FX }, quantityPrecision: 2, direction: "long", entry: 155.2, stop: 154.7, accountCurrency: "USD" };
    const text = riskAmountFor(fx, 0.15) as string;
    expect(sized(riskToQuantity(fx, Number(text))).quantity).toBe(0.15);
    expect(riskAmountFor(btcRisk({ stop: null }), 0.01)).toBeNull();
  });
});

describe("risk typed in the size field", () => {
  it("reads 'risk 20', '20R$' and '$20 risk' as a risk", () => {
    expect(detectRiskSize("risk 20", "USD")).toEqual({ amount: "20", token: "risk" });
    expect(detectRiskSize("Risk: $20", "USD")).toEqual({ amount: "20", token: "risk" });
    expect(detectRiskSize("$20 risk", "USD")).toEqual({ amount: "20", token: "risk" });
    expect(detectRiskSize("20 usd risk", "USD")).toEqual({ amount: "20", token: "risk" });
    expect(detectRiskSize("20R$", "USD")).toEqual({ amount: "20", token: "R$" });
    expect(detectRiskSize("20 r$", "USD")).toEqual({ amount: "20", token: "R$" });
    // A lone "risk" switches before the digits are typed.
    expect(detectRiskSize("risk", "USD")).toEqual({ amount: "", token: "risk" });
  });

  it("stays conservative: plain numbers, money and other currencies are not a risk", () => {
    expect(detectRiskSize("20", "USD")).toBeNull();
    expect(detectRiskSize("$20", "USD")).toBeNull();
    expect(detectRiskSize("20r", "USD")).toBeNull();
    expect(detectRiskSize("20 R", "USD")).toBeNull();
    expect(detectRiskSize("0.01 btc", "USD")).toBeNull();
    // Another currency than the account's: left alone.
    expect(detectRiskSize("€20 risk", "USD")).toBeNull();
    expect(detectRiskSize("risk 20 eur", "USD")).toBeNull();
    expect(detectRiskSize("€20 risk", "EUR")).toEqual({ amount: "20", token: "risk" });
  });

  it("strips the account currency from a risk typed while sizing from risk", () => {
    expect(riskAmountText("$20", "USD")).toEqual({ amount: "20" });
    expect(riskAmountText("20 usd", "USD")).toEqual({ amount: "20" });
    expect(riskAmountText("risk 20", "USD")).toEqual({ amount: "20" });
    expect(riskAmountText("20", "USD")).toEqual({ amount: "20" });
    expect(riskAmountText("20 eur", "USD")).toEqual({ amount: "20 eur", unknown: "eur" });
    expect(isMoneyToken("$", "USD")).toBe(true);
    expect(isMoneyToken("¥", "USD")).toBe(false);
  });
});
