/**
 * Forex regression suite (lib/journal/calc/forex.ts).
 *
 * Every expected figure below is worked out by hand in the comment next to it,
 * from the conventions in forex.ts — never copied from the engine's output:
 *
 *   price           = QUOTE per 1 BASE
 *   pips            = direction × (exit − entry) ÷ pip size
 *   gross (quote)   = direction × (exit − entry) × lots × 100 000
 *   pip value       = lots × 100 000 × pip size                (quote currency)
 *   risk (quote)    = |entry − stop| × lots × 100 000
 *   net             = gross − commission + swap − other costs  (swap signed: − paid)
 *   R               = net ÷ initial risk          (rounded to 4 places)
 *   planned R:R     = |target − entry| ÷ |entry − stop|  (2 places)
 *
 * Quote → account conversion:
 *   account = quote   → none
 *   account = base    → ÷ the trade's own price (exit for P&L and pip value, stop for risk)
 *   otherwise         → × the rate entered on the trade, or nothing (never invented)
 */
import { describe, expect, it } from "vitest";
import { blockingIssues } from "@/lib/journal/calc/common";
import { calculateForex, defaultPipSize, type ForexSpec, forexSpecFromInstrument, needsQuoteRate } from "@/lib/journal/calc/forex";

const pair = (base: string, quote: string, pipSize = defaultPipSize(quote)): ForexSpec => ({ baseCurrency: base, quoteCurrency: quote, contractSize: 100_000, pipSize });

const EURUSD = pair("EUR", "USD");
const GBPUSD = pair("GBP", "USD");
const USDJPY = pair("USD", "JPY");
const EURGBP = pair("EUR", "GBP");
const GBPJPY = pair("GBP", "JPY");
// Exotics: brokers quote USDTRY and EURZAR to 4 decimals with a 0.0001 pip.
const USDTRY = pair("USD", "TRY", 0.0001);
const EURZAR = pair("EUR", "ZAR", 0.0001);

describe("forex majors", () => {
  it("EURUSD long on a USD account (account = quote, no conversion)", () => {
    const r = calculateForex(
      { direction: "long", entry: 1.085, exit: 1.09, stop: 1.082, target: 1.094, lots: 2, accountCurrency: "USD", balanceAtEntry: 50_000, commission: 14, swap: -3.2 },
      EURUSD,
    );
    // pips: (1.0900 − 1.0850) ÷ 0.0001 = 0.0050 ÷ 0.0001 = 50
    expect(r.pips).toBe(50);
    // pip value: 2 × 100 000 × 0.0001 = 20 USD
    expect(r.pipValue).toBe(20);
    // gross: 0.0050 × 2 × 100 000 = 1 000 USD  (= 50 pips × 20 USD)
    expect(r.gross).toBe(1000);
    // net: 1 000 − 14 commission + (−3.20 swap paid) = 982.80
    expect(r.net).toBe(982.8);
    // risk: (1.0850 − 1.0820) × 2 × 100 000 = 0.0030 × 200 000 = 600 USD
    expect(r.initialRisk).toBe(600);
    // risk %: 600 ÷ 50 000 × 100 = 1.2
    expect(r.riskPct).toBe(1.2);
    // R: 982.80 ÷ 600 = 1.638
    expect(r.realizedR).toBe(1.638);
    // planned R:R: (1.0940 − 1.0850) ÷ (1.0850 − 1.0820) = 0.0090 ÷ 0.0030 = 3
    expect(r.plannedRR).toBe(3);
    expect(r.conversion).toBeNull();
    expect(r.issues).toEqual([]);
  });

  it("EURUSD short on a EUR account (account = base: ÷ exit price for P&L, ÷ stop price for risk)", () => {
    const r = calculateForex(
      { direction: "short", entry: 1.1, exit: 1.095, stop: 1.104, target: 1.09, lots: 1, accountCurrency: "EUR", commission: 6 },
      EURUSD,
    );
    // pips: −1 × (1.0950 − 1.1000) ÷ 0.0001 = 50
    expect(r.pips).toBe(50);
    // gross quote: −1 × (1.0950 − 1.1000) × 100 000 = +500 USD; in EUR at the exit: 500 ÷ 1.0950 = 456.621004566…
    expect(r.gross).toBeCloseTo(456.621004566, 6);
    // pip value: 1 × 100 000 × 0.0001 = 10 USD ÷ 1.0950 = 9.132420091… EUR
    expect(r.pipValue).toBeCloseTo(9.132420091, 6);
    // net: 456.621004566 − 6 = 450.621004566 EUR
    expect(r.net).toBeCloseTo(450.621004566, 6);
    // risk: |1.1000 − 1.1040| × 100 000 = 400 USD; at the stop: 400 ÷ 1.1040 = 362.318840580 EUR
    expect(r.initialRisk).toBeCloseTo(362.31884058, 6);
    // R: 450.621004566 ÷ 362.318840580 = 1.24371… → 1.2437
    expect(r.realizedR).toBe(1.2437);
    // planned: |1.0900 − 1.1000| ÷ |1.1000 − 1.1040| = 0.0100 ÷ 0.0040 = 2.5
    expect(r.plannedRR).toBe(2.5);
    // rate disclosed: 1 ÷ 1.0950 = 0.913242009…
    expect(r.conversion?.from).toBe("USD");
    expect(r.conversion?.to).toBe("EUR");
    expect(r.conversion?.rate).toBeCloseTo(0.913242009, 8);
  });

  it("GBPUSD losing long on a GBP account (account = base)", () => {
    const r = calculateForex({ direction: "long", entry: 1.27, exit: 1.265, stop: 1.266, lots: 0.5, accountCurrency: "GBP" }, GBPUSD);
    // pips: (1.2650 − 1.2700) ÷ 0.0001 = −50
    expect(r.pips).toBe(-50);
    // gross: (1.2650 − 1.2700) × 0.5 × 100 000 = −250 USD ÷ 1.2650 = −197.628458498 GBP
    expect(r.gross).toBeCloseTo(-197.628458498, 6);
    // risk: (1.2700 − 1.2660) × 50 000 = 200 USD ÷ 1.2660 = 157.977883096 GBP
    expect(r.initialRisk).toBeCloseTo(157.977883096, 6);
    // R: −(250 ÷ 1.265) ÷ (200 ÷ 1.266) = −1.25 × 1.266 ÷ 1.265 = −1.250988… → −1.251
    expect(r.realizedR).toBe(-1.251);
    // exit beyond the stop (slippage) is a loss larger than 1R, not capped
    expect(r.realizedR as number).toBeLessThan(-1);
  });

  it("USDJPY on a USD account (base) and on a JPY account (quote), pip size 0.01", () => {
    const input = { direction: "long" as const, entry: 155.2, exit: 156, stop: 154.7, target: 156.7, lots: 1 };
    const usd = calculateForex({ ...input, accountCurrency: "USD" }, USDJPY);
    // pips: (156.00 − 155.20) ÷ 0.01 = 80
    expect(usd.pips).toBe(80);
    // gross: 0.80 × 100 000 = 80 000 JPY ÷ 156.00 = 512.820512821 USD
    expect(usd.gross).toBeCloseTo(512.820512821, 6);
    // pip value: 1 × 100 000 × 0.01 = 1 000 JPY ÷ 156.00 = 6.410256410 USD
    expect(usd.pipValue).toBeCloseTo(6.41025641, 6);
    // risk: 0.50 × 100 000 = 50 000 JPY ÷ 154.70 = 323.206205559 USD
    expect(usd.initialRisk).toBeCloseTo(323.206205559, 6);
    // R: (80 000 ÷ 156) ÷ (50 000 ÷ 154.7) = 1.6 × 154.7 ÷ 156 = 247.52 ÷ 156 = 1.58667 → 1.5867
    expect(usd.realizedR).toBe(1.5867);
    // planned: 1.50 ÷ 0.50 = 3
    expect(usd.plannedRR).toBe(3);

    const jpy = calculateForex({ ...input, accountCurrency: "JPY", commission: 1_000 }, USDJPY);
    // account = quote: gross 80 000 JPY, risk 50 000 JPY, pip value 1 000 JPY, no conversion
    expect(jpy.gross).toBe(80_000);
    expect(jpy.pipValue).toBe(1_000);
    expect(jpy.initialRisk).toBe(50_000);
    // net: 80 000 − 1 000 = 79 000; R: 79 000 ÷ 50 000 = 1.58
    expect(jpy.net).toBe(79_000);
    expect(jpy.realizedR).toBe(1.58);
    expect(jpy.conversion).toBeNull();
  });
});

describe("forex minors", () => {
  it("EURGBP on GBP (quote), EUR (base) and USD (needs a rate) accounts", () => {
    const input = { direction: "long" as const, entry: 0.85, exit: 0.854, stop: 0.848, target: 0.858, lots: 1 };
    // gross quote: (0.8540 − 0.8500) × 100 000 = 400 GBP; risk quote: 0.0020 × 100 000 = 200 GBP
    const gbp = calculateForex({ ...input, accountCurrency: "GBP" }, EURGBP);
    expect(gbp.gross).toBe(400);
    expect(gbp.initialRisk).toBe(200);
    // R: 400 ÷ 200 = 2; planned: 0.0080 ÷ 0.0020 = 4
    expect(gbp.realizedR).toBe(2);
    expect(gbp.plannedRR).toBe(4);

    const eur = calculateForex({ ...input, accountCurrency: "EUR" }, EURGBP);
    // 400 GBP ÷ 0.8540 = 468.384074941 EUR; risk 200 ÷ 0.8480 = 235.849056604 EUR
    expect(eur.gross).toBeCloseTo(468.384074941, 6);
    expect(eur.initialRisk).toBeCloseTo(235.849056604, 6);

    const usd = calculateForex({ ...input, accountCurrency: "USD", quoteToAccountRate: 1.27, commission: 8 }, EURGBP);
    // 400 GBP × 1.27 = 508 USD; pip value 10 GBP × 1.27 = 12.70 USD; risk 200 × 1.27 = 254 USD
    expect(usd.gross).toBe(508);
    expect(usd.pipValue).toBe(12.7);
    expect(usd.initialRisk).toBe(254);
    // net 508 − 8 = 500; R 500 ÷ 254 = 1.968503… → 1.9685
    expect(usd.net).toBe(500);
    expect(usd.realizedR).toBe(1.9685);
    expect(usd.conversion).toMatchObject({ from: "GBP", to: "USD", rate: 1.27 });
    expect(needsQuoteRate(EURGBP, "USD")).toBe(true);
    expect(needsQuoteRate(EURGBP, "EUR")).toBe(false);
  });

  it("GBPJPY short on a JPY account (quote) with commission and swap", () => {
    const r = calculateForex(
      { direction: "short", entry: 195.5, exit: 194.8, stop: 196, target: 194, lots: 0.3, accountCurrency: "JPY", commission: 700, swap: -150 },
      GBPJPY,
    );
    // pips: −1 × (194.80 − 195.50) ÷ 0.01 = 70
    expect(r.pips).toBe(70);
    // pip value: 0.3 × 100 000 × 0.01 = 300 JPY
    expect(r.pipValue).toBe(300);
    // gross: 0.70 × 0.3 × 100 000 = 21 000 JPY  (= 70 pips × 300)
    expect(r.gross).toBe(21_000);
    // net: 21 000 − 700 − 150 = 20 150
    expect(r.net).toBe(20_150);
    // risk: (196.00 − 195.50) × 30 000 = 15 000 JPY
    expect(r.initialRisk).toBe(15_000);
    // R: 20 150 ÷ 15 000 = 1.343333 → 1.3433
    expect(r.realizedR).toBe(1.3433);
    // planned: 1.50 ÷ 0.50 = 3
    expect(r.plannedRR).toBe(3);
  });

  it("GBPJPY on a GBP account (base): ÷ exit for P&L, ÷ stop for risk", () => {
    const r = calculateForex({ direction: "short", entry: 195.5, exit: 194.8, stop: 196, lots: 0.3, accountCurrency: "GBP" }, GBPJPY);
    // 21 000 JPY ÷ 194.80 = 107.802874743 GBP; 15 000 JPY ÷ 196.00 = 76.530612245 GBP
    expect(r.gross).toBeCloseTo(107.802874743, 6);
    expect(r.initialRisk).toBeCloseTo(76.530612245, 6);
  });
});

describe("forex exotics", () => {
  it("USDTRY long on a USD account (base), pip 0.0001", () => {
    const r = calculateForex({ direction: "long", entry: 34.25, exit: 34.35, stop: 34.2, lots: 0.1, accountCurrency: "USD" }, USDTRY);
    // pips: (34.3500 − 34.2500) ÷ 0.0001 = 1 000
    expect(r.pips).toBe(1000);
    // gross: 0.10 × 0.1 × 100 000 = 1 000 TRY ÷ 34.35 = 29.112081514 USD
    expect(r.gross).toBeCloseTo(29.112081514, 6);
    // pip value: 0.1 × 100 000 × 0.0001 = 1 TRY ÷ 34.35 = 0.029112082 USD
    expect(r.pipValue).toBeCloseTo(0.029112082, 8);
    // risk: 0.05 × 10 000 = 500 TRY ÷ 34.20 = 14.619883041 USD
    expect(r.initialRisk).toBeCloseTo(14.619883041, 6);
  });

  it("EURZAR short on a EUR account (base) and on a USD account with a ZAR→USD rate", () => {
    const input = { direction: "short" as const, entry: 20.15, exit: 20.05, stop: 20.2, lots: 0.2 };
    const eur = calculateForex({ ...input, accountCurrency: "EUR" }, EURZAR);
    // pips: −1 × (20.0500 − 20.1500) ÷ 0.0001 = 1 000
    expect(eur.pips).toBe(1000);
    // gross: 0.10 × 0.2 × 100 000 = 2 000 ZAR ÷ 20.05 = 99.750623441 EUR
    expect(eur.gross).toBeCloseTo(99.750623441, 6);
    // risk: 0.05 × 20 000 = 1 000 ZAR ÷ 20.20 = 49.504950495 EUR
    expect(eur.initialRisk).toBeCloseTo(49.504950495, 6);

    const usd = calculateForex({ ...input, accountCurrency: "USD", quoteToAccountRate: 0.055 }, EURZAR);
    // 2 000 ZAR × 0.055 = 110 USD; risk 1 000 × 0.055 = 55 USD; R = 110 ÷ 55 = 2
    expect(usd.gross).toBe(110);
    expect(usd.initialRisk).toBe(55);
    expect(usd.realizedR).toBe(2);
  });

  it("an instrument row without a pip size falls back to the standard one", () => {
    expect(forexSpecFromInstrument({ baseAsset: "usd", quoteCurrency: "try", contractSize: 100_000, pipSize: null }).pipSize).toBe(0.0001);
    expect(forexSpecFromInstrument({ baseAsset: "gbp", quoteCurrency: "jpy", contractSize: 100_000, pipSize: null }).pipSize).toBe(0.01);
    expect(forexSpecFromInstrument({ baseAsset: "eur", quoteCurrency: "zar", contractSize: 100_000, pipSize: 0.001 }).pipSize).toBe(0.001);
  });
});

describe("forex missing rate", () => {
  it("EURGBP on a USD account without a rate: no invented money figures, a blocking issue", () => {
    const r = calculateForex({ direction: "long", entry: 0.85, exit: 0.854, stop: 0.848, target: 0.858, lots: 1, accountCurrency: "USD", commission: 8 }, EURGBP);
    expect(r.gross).toBeNull();
    expect(r.net).toBeNull();
    expect(r.pipValue).toBeNull();
    expect(r.initialRisk).toBeNull();
    expect(r.realizedR).toBeNull();
    // Currency-free figures are still known: pips 40, planned R:R 0.0080 ÷ 0.0020 = 4
    expect(r.pips).toBe(40);
    expect(r.plannedRR).toBe(4);
    expect(blockingIssues(r.issues, "closed").map((i) => i.field)).toEqual(["quoteToAccountRate"]);
  });

  it("an open EURGBP trade with no rate keeps risk empty with an info issue only", () => {
    const r = calculateForex({ direction: "long", entry: 0.85, stop: 0.848, lots: 1, accountCurrency: "USD" }, EURGBP);
    expect(r.gross).toBeNull();
    expect(r.initialRisk).toBeNull();
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ field: "quoteToAccountRate", severity: "info" });
    expect(blockingIssues(r.issues, "open")).toEqual([]);
  });

  it("a broker's P&L entered by hand needs no rate", () => {
    const r = calculateForex({ direction: "long", entry: 0.85, exit: 0.854, lots: 1, accountCurrency: "USD", manualGross: 507.3, commission: 7.3 }, EURGBP);
    // net: 507.30 − 7.30 = 500
    expect(r.gross).toBe(507.3);
    expect(r.net).toBe(500);
    expect(r.issues).toEqual([]);
  });

  it("a stop on the wrong side defines no risk", () => {
    const r = calculateForex({ direction: "long", entry: 1.085, exit: 1.09, stop: 1.087, lots: 1, accountCurrency: "USD" }, EURUSD);
    expect(r.initialRisk).toBeNull();
    expect(r.realizedR).toBeNull();
    expect(r.issues.map((i) => i.field)).toContain("stopLoss");
  });
});
