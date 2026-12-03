/**
 * Position-sizing regression suite (lib/journal/calc/sizing.ts).
 *
 * Every expected figure is worked out by hand in the comment next to it:
 *
 *   value → quantity   linear:  quantity = amount ÷ (price × contract size)   (rounded to the precision, nearest)
 *                      inverse: contracts = amount ÷ contract size           (no price)
 *                      forex:   lots = amount ÷ (price × 100 000)
 *   quantity → value   the reverse multiplication
 *   risk → quantity    quantity = risk ÷ (loss per unit at the stop, in the account currency),
 *                      rounded DOWN to the precision so the risk at the stop never exceeds what was typed
 */
import { describe, expect, it } from "vitest";
import type { CryptoSpec } from "@/lib/journal/calc/crypto";
import type { ForexSpec } from "@/lib/journal/calc/forex";
import {
  marginFor,
  quantityToQuote,
  quoteToQuantity,
  riskAtStop,
  riskToQuantity,
  ROUNDING_WARN_PCT,
  roundingMatters,
  type RiskSizing,
  type SizingSpec,
} from "@/lib/journal/calc/sizing";

const LINEAR: SizingSpec = { kind: "linear", contractSize: 1, quantityPrecision: 3, quoteCurrency: "USDT", unitLabel: "BTC" };
const INVERSE: SizingSpec = { kind: "inverse", contractSize: 100, quantityPrecision: 0, quoteCurrency: "USD", unitLabel: "contracts" };
const FOREX: SizingSpec = { kind: "forex", contractSize: 100_000, quantityPrecision: 2, quoteCurrency: "USD", unitLabel: "lots" };

const BTCUSDT: CryptoSpec = { marketType: "perpetual", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1 };
const BTCUSD_INV: CryptoSpec = { marketType: "perpetual", contractType: "inverse", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "BTC", contractSize: 100 };
const EURUSD: ForexSpec = { baseCurrency: "EUR", quoteCurrency: "USD", contractSize: 100_000, pipSize: 0.0001 };
const USDJPY: ForexSpec = { baseCurrency: "USD", quoteCurrency: "JPY", contractSize: 100_000, pipSize: 0.01 };
const EURGBP: ForexSpec = { baseCurrency: "EUR", quoteCurrency: "GBP", contractSize: 100_000, pipSize: 0.0001 };

describe("value → quantity", () => {
  it("linear: an exact amount converts without rounding", () => {
    const r = quoteToQuantity(LINEAR, 654.91, 65_491);
    // 654.91 ÷ 65 491 = 0.01 BTC exactly
    expect(r.ok && r.quantity).toBe(0.01);
    expect(r.ok && r.value).toBeCloseTo(654.91, 8);
    expect(r.ok && r.rounded).toBe(false);
  });

  it("linear: rounding to 3 decimals is reported, with a warning above 1%", () => {
    const down = quoteToQuantity(LINEAR, 1000, 65_000);
    // 1 000 ÷ 65 000 = 0.0153846… → 0.015; value 0.015 × 65 000 = 975; difference −25 = −2.5%
    expect(down.ok && down.quantity).toBe(0.015);
    expect(down.ok && down.value).toBeCloseTo(975, 8);
    expect(down.ok && down.difference).toBeCloseTo(-25, 8);
    expect(down.ok && down.differencePct).toBeCloseTo(-2.5, 6);
    if (!down.ok) throw new Error("expected ok");
    expect(roundingMatters(down)).toBe(true);
    expect(Math.abs(down.differencePct) >= ROUNDING_WARN_PCT).toBe(true);

    const up = quoteToQuantity(LINEAR, 1000, 64_000);
    // 1 000 ÷ 64 000 = 0.015625 → 0.016 (nearest); value 0.016 × 64 000 = 1 024; +24 = +2.4%
    expect(up.ok && up.quantity).toBe(0.016);
    expect(up.ok && up.value).toBeCloseTo(1024, 8);
    expect(up.ok && up.differencePct).toBeCloseTo(2.4, 6);
  });

  it("inverse: contracts from the contract value, no price needed", () => {
    const r = quoteToQuantity(INVERSE, 1040, null);
    // 1 040 ÷ 100 = 10.4 → 10 contracts; value 10 × 100 = 1 000; −40 = −3.846153…%
    expect(r.ok && r.quantity).toBe(10);
    expect(r.ok && r.value).toBe(1000);
    expect(r.ok && r.differencePct).toBeCloseTo(-3.846154, 5);
  });

  it("forex: lots from a notional", () => {
    // 108 500 ÷ (1.0850 × 100 000) = 1 lot; 54 250 ÷ 108 500 = 0.5 lot
    expect(quoteToQuantity(FOREX, 108_500, 1.085)).toMatchObject({ ok: true, quantity: 1 });
    expect(quoteToQuantity(FOREX, 54_250, 1.085)).toMatchObject({ ok: true, quantity: 0.5 });
  });

  it("below the minimum quantity is refused with the minimum and its value", () => {
    const r = quoteToQuantity(LINEAR, 10, 65_000);
    // 10 ÷ 65 000 = 0.000153… → 0 at 3 decimals; minimum 0.001 BTC = 0.001 × 65 000 = 65 USDT
    expect(r.ok).toBe(false);
    if (r.ok || r.reason !== "tooSmall") throw new Error("expected tooSmall");
    expect(r.minimum).toBe(0.001);
    expect(r.minimumValue).toBeCloseTo(65, 8);
  });

  it("zero, negative, missing price and missing contract size are refused", () => {
    expect(quoteToQuantity(LINEAR, 0, 65_000)).toEqual({ ok: false, reason: "amount" });
    expect(quoteToQuantity(LINEAR, -100, 65_000)).toEqual({ ok: false, reason: "amount" });
    expect(quoteToQuantity(LINEAR, 100, null)).toEqual({ ok: false, reason: "price" });
    expect(quoteToQuantity(LINEAR, 100, 0)).toEqual({ ok: false, reason: "price" });
    expect(quoteToQuantity({ ...LINEAR, contractSize: 0 }, 100, 65_000)).toEqual({ ok: false, reason: "contractSize" });
  });
});

describe("quantity → value", () => {
  it("linear, inverse and forex", () => {
    // 0.25 × 64 000 × 1 = 16 000
    expect(quantityToQuote(LINEAR, 0.25, 64_000)).toBeCloseTo(16_000, 8);
    // 25 × 100 = 2 500 (price ignored)
    expect(quantityToQuote(INVERSE, 25, null)).toBe(2500);
    // 0.3 × 1.0850 × 100 000 = 32 550
    expect(quantityToQuote(FOREX, 0.3, 1.085)).toBeCloseTo(32_550, 6);
    expect(quantityToQuote(LINEAR, 0, 64_000)).toBeNull();
    expect(quantityToQuote(LINEAR, 1, null)).toBeNull();
  });

  it("margin = notional ÷ leverage", () => {
    // 16 000 ÷ 8 = 2 000
    expect(marginFor(16_000, 8)).toBe(2000);
    expect(marginFor(16_000, null)).toBeNull();
    expect(marginFor(16_000, 0)).toBeNull();
  });
});

describe("risk → quantity (rounded down)", () => {
  const btc = (over: Partial<RiskSizing> = {}): RiskSizing => ({
    engine: { assetClass: "crypto", spec: BTCUSDT },
    quantityPrecision: 3,
    direction: "long",
    entry: 65_000,
    stop: 64_350,
    accountCurrency: "USD",
    ...over,
  });

  it("linear BTCUSDT: 20 USD at a 650 stop distance", () => {
    const r = riskToQuantity(btc(), 20);
    if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
    // 20 ÷ 650 = 0.030769… → down to 0.030 (0.031 would risk 0.031 × 650 = 20.15 > 20)
    expect(r.quantity).toBe(0.03);
    // risk at the stop: 0.030 × 650 = 19.50; shortfall 0.50 = 2.5%
    expect(r.risk).toBeCloseTo(19.5, 8);
    expect(r.risk).toBeLessThanOrEqual(20);
    expect(r.shortfall).toBeCloseTo(0.5, 8);
    expect(r.shortfallPct).toBeCloseTo(2.5, 6);
    expect(r.rounded).toBe(true);
    // USDT taken at par against the USD account, disclosed
    expect(r.conversion).toMatchObject({ from: "USDT", to: "USD", rate: 1 });
    expect(riskAtStop(btc(), 0.031)).toBeCloseTo(20.15, 8);
  });

  it("EURUSD on a USD account: 100 USD at a 30-pip stop", () => {
    const r = riskToQuantity({ engine: { assetClass: "forex", spec: EURUSD }, quantityPrecision: 2, direction: "long", entry: 1.085, stop: 1.082, accountCurrency: "USD" }, 100);
    if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
    // per lot: 0.0030 × 100 000 = 300 USD; 100 ÷ 300 = 0.333… → 0.33 lots; risk 0.33 × 300 = 99
    expect(r.quantity).toBe(0.33);
    expect(r.risk).toBeCloseTo(99, 6);
    expect(r.shortfall).toBeCloseTo(1, 6);
    expect(r.conversion).toBeNull();
  });

  it("USDJPY on a USD account: the loss is converted at the stop price", () => {
    const r = riskToQuantity({ engine: { assetClass: "forex", spec: USDJPY }, quantityPrecision: 2, direction: "long", entry: 155.2, stop: 154.7, accountCurrency: "USD" }, 100);
    if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
    // per lot: 0.50 × 100 000 = 50 000 JPY ÷ 154.70 = 323.2062 USD; 100 ÷ 323.2062 = 100 × 154.7 ÷ 50 000 = 0.3094 → 0.30
    expect(r.quantity).toBe(0.3);
    // risk: 0.30 × 50 000 = 15 000 JPY ÷ 154.70 = 96.961862 USD
    expect(r.risk).toBeCloseTo(96.961862, 5);
    expect(r.conversion?.from).toBe("JPY");
  });

  it("EURGBP on a USD account: refused without a rate, sized with one", () => {
    const base: RiskSizing = { engine: { assetClass: "forex", spec: EURGBP }, quantityPrecision: 2, direction: "short", entry: 0.85, stop: 0.852, accountCurrency: "USD" };
    expect(riskToQuantity(base, 500)).toEqual({ ok: false, reason: "rate", from: "GBP", to: "USD" });
    const r = riskToQuantity({ ...base, engine: { assetClass: "forex", spec: EURGBP, rate: 1.27 } }, 500);
    if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
    // per lot: 0.0020 × 100 000 = 200 GBP × 1.27 = 254 USD; 500 ÷ 254 = 1.9685 → 1.96; risk 1.96 × 254 = 497.84
    expect(r.quantity).toBe(1.96);
    expect(r.risk).toBeCloseTo(497.84, 6);
  });

  it("inverse BTCUSD on a USD account: whole contracts", () => {
    const r = riskToQuantity({ engine: { assetClass: "crypto", spec: BTCUSD_INV }, quantityPrecision: 0, direction: "long", entry: 50_000, stop: 45_000, accountCurrency: "USD" }, 255);
    if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
    // per contract: 100 × (1/45 000 − 1/50 000) = 100 × 5 000 ÷ 2.25e9 = 2.222e-4 BTC × 45 000 = 10 USD
    // 255 ÷ 10 = 25.5 → 25 contracts; risk 250
    expect(r.quantity).toBe(25);
    expect(r.risk).toBeCloseTo(250, 6);
  });

  it("below the minimum: refused with the minimum and its risk", () => {
    const r = riskToQuantity(btc(), 0.5);
    // 0.5 ÷ 650 = 0.00077 → 0 at 3 decimals; minimum 0.001 BTC risks 0.001 × 650 = 0.65
    if (r.ok || r.reason !== "tooSmall") throw new Error("expected tooSmall");
    expect(r.minimum).toBe(0.001);
    expect(r.minimumRisk).toBeCloseTo(0.65, 8);
  });

  it("edge cases: zero, negative, missing stop/entry, wrong-side stop", () => {
    expect(riskToQuantity(btc(), 0)).toEqual({ ok: false, reason: "amount" });
    expect(riskToQuantity(btc(), -20)).toEqual({ ok: false, reason: "amount" });
    expect(riskToQuantity(btc({ stop: null }), 20)).toEqual({ ok: false, reason: "stop" });
    expect(riskToQuantity(btc({ entry: null }), 20)).toEqual({ ok: false, reason: "entry" });
    expect(riskToQuantity(btc({ entry: null, stop: undefined }), 20)).toEqual({ ok: false, reason: "entryAndStop" });
    // long with a stop above the entry
    expect(riskToQuantity(btc({ stop: 66_000 }), 20)).toEqual({ ok: false, reason: "stopSide" });
    // short with a stop below the entry
    expect(riskToQuantity(btc({ direction: "short", stop: 64_000 }), 20)).toEqual({ ok: false, reason: "stopSide" });
    expect(riskAtStop(btc({ stop: 66_000 }), 0.03)).toBeNull();
    expect(riskAtStop(btc(), 0)).toBeNull();
  });
});
