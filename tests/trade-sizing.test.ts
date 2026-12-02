import { describe, expect, it } from "vitest";
import {
  contractSizeWarning,
  detectSizeUnit,
  marginFor,
  quantityToQuote,
  quoteAmountFor,
  quoteToQuantity,
  roundingMatters,
  sizeTokens,
  sizeUnitLabel,
  sizingNeedsPrice,
  type SizingSpec,
} from "@/lib/journal/calc/sizing";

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
