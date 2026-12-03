/**
 * Crypto regression suite (lib/journal/calc/crypto.ts, fills.ts).
 *
 * Every expected figure is worked out by hand in the comment next to it:
 *
 *   linear  P&L (quote)  = direction × (exit − entry) × quantity × contract size
 *   linear  notional     = price × quantity × contract size
 *   inverse P&L (base)   = direction × quantity × contract size × (1/entry − 1/exit)
 *   inverse notional     = quantity × contract size  (quote value per contract)
 *   fee from a rate      = rate × notional at that fill (inverse: ÷ price, in the base asset)
 *   net                  = gross − fees + funding − other costs  (funding signed: − paid)
 *   margin               = notional ÷ leverage (reference only; never changes P&L or risk)
 *   risk                 = |loss at the stop|, converted at the stop price
 *
 * Fills: linear averages are quantity-weighted arithmetic means; inverse
 * averages are quantity-weighted harmonic means (P&L ∝ 1/price).
 */
import { describe, expect, it } from "vitest";
import { blockingIssues } from "@/lib/journal/calc/common";
import { calculateCrypto, type CryptoSpec, notional, resolveCryptoFees, settlementPnl } from "@/lib/journal/calc/crypto";
import { resolvePosition, summarizeFills } from "@/lib/journal/calc/fills";

const spec = (over: Partial<CryptoSpec>): CryptoSpec => ({
  marketType: "perpetual",
  contractType: "linear",
  baseAsset: "BTC",
  quoteCurrency: "USDT",
  settlementCurrency: "USDT",
  contractSize: 1,
  makerFeeRate: null,
  takerFeeRate: null,
  ...over,
});

const BTC_SPOT = spec({ marketType: "spot" });
const ETH_PERP = spec({ baseAsset: "ETH", makerFeeRate: 0.0002, takerFeeRate: 0.0005 });
// 1 contract = 0.001 BTC, USD-settled quarterly future.
const BTC_FUT = spec({ marketType: "futures", quoteCurrency: "USD", settlementCurrency: "USD", contractSize: 0.001 });
// Coin-margined: 1 contract = 100 USD, settled in BTC.
const BTC_INVERSE = spec({ contractType: "inverse", quoteCurrency: "USD", settlementCurrency: "BTC", contractSize: 100, makerFeeRate: 0.0002, takerFeeRate: 0.0005 });

describe("spot", () => {
  it("a BTCUSDT spot long on a USD account (USDT counted as 1 USD)", () => {
    const r = calculateCrypto(
      { direction: "long", entry: 60_000, exit: 63_000, stop: 58_000, target: 66_000, quantity: 0.5, accountCurrency: "USD", balanceAtEntry: 10_000, fees: 30 },
      BTC_SPOT,
    );
    // notional: 60 000 × 0.5 × 1 = 30 000
    expect(r.notional).toBe(30_000);
    // gross: (63 000 − 60 000) × 0.5 = 1 500 USDT = 1 500 USD at par
    expect(r.gross).toBe(1500);
    // net: 1 500 − 30 = 1 470
    expect(r.net).toBe(1470);
    // risk: (60 000 − 58 000) × 0.5 = 1 000; risk %: 1 000 ÷ 10 000 × 100 = 10
    expect(r.initialRisk).toBe(1000);
    expect(r.riskPct).toBe(10);
    // R: 1 470 ÷ 1 000 = 1.47; planned: 6 000 ÷ 2 000 = 3
    expect(r.realizedR).toBe(1.47);
    expect(r.plannedRR).toBe(3);
    expect(r.conversion).toMatchObject({ from: "USDT", to: "USD", rate: 1 });
    expect(r.issues).toEqual([]);
  });

  it("rejects a spot short with a blocking issue", () => {
    const r = calculateCrypto({ direction: "short", entry: 60_000, exit: 59_000, quantity: 0.5, accountCurrency: "USD" }, BTC_SPOT);
    expect(blockingIssues(r.issues, "closed").map((i) => i.field)).toContain("direction");
  });
});

describe("linear perpetual and futures", () => {
  const short = { direction: "short" as const, entry: 3000, exit: 2900, stop: 3050, target: 2800, quantity: 4, accountCurrency: "USDT", entryLiquidity: "maker" as const, exitLiquidity: "taker" as const };

  it("ETHUSDT perpetual short: maker entry, taker exit, funding paid", () => {
    const r = calculateCrypto({ ...short, funding: -2.5, leverage: 10 }, ETH_PERP);
    // notional at entry: 3 000 × 4 = 12 000; margin: 12 000 ÷ 10 = 1 200
    expect(r.notional).toBe(12_000);
    expect(r.marginUsed).toBe(1200);
    // gross: −1 × (2 900 − 3 000) × 4 = 400
    expect(r.gross).toBe(400);
    // fees: maker 12 000 × 0.0002 = 2.40; taker at exit 2 900 × 4 = 11 600 × 0.0005 = 5.80; total 8.20
    expect(r.fees).toBeCloseTo(8.2, 10);
    expect(r.feeSource).toBe("rates");
    // net: 400 − 8.20 + (−2.50) = 389.30
    expect(r.net).toBeCloseTo(389.3, 8);
    // risk: (3 050 − 3 000) × 4 = 200; R: 389.30 ÷ 200 = 1.9465
    expect(r.initialRisk).toBe(200);
    expect(r.realizedR).toBe(1.9465);
    // planned: 200 ÷ 50 = 4
    expect(r.plannedRR).toBe(4);
  });

  it("funding received adds to net (sign convention: + received, − paid)", () => {
    const r = calculateCrypto({ ...short, funding: 2.5 }, ETH_PERP);
    // net: 400 − 8.20 + 2.50 = 394.30
    expect(r.net).toBeCloseTo(394.3, 8);
  });

  it("leverage changes the margin only, never P&L or risk", () => {
    const x10 = calculateCrypto({ ...short, leverage: 10 }, ETH_PERP);
    const x50 = calculateCrypto({ ...short, leverage: 50 }, ETH_PERP);
    const none = calculateCrypto({ ...short }, ETH_PERP);
    // margin: 12 000 ÷ 50 = 240; without leverage there is no margin figure
    expect(x50.marginUsed).toBe(240);
    expect(none.marginUsed).toBeNull();
    for (const r of [x50, none]) {
      expect(r.gross).toBe(x10.gross);
      expect(r.net).toBe(x10.net);
      expect(r.initialRisk).toBe(x10.initialRisk);
      expect(r.realizedR).toBe(x10.realizedR);
      expect(r.notional).toBe(x10.notional);
    }
  });

  it("all-taker fees by default", () => {
    const r = calculateCrypto({ ...short, entryLiquidity: undefined, exitLiquidity: undefined }, ETH_PERP);
    // 12 000 × 0.0005 = 6.00 + 11 600 × 0.0005 = 5.80 → 11.80
    expect(r.fees).toBeCloseTo(11.8, 10);
  });

  it("BTC USD-settled future, contract size 0.001 BTC", () => {
    const r = calculateCrypto({ direction: "long", entry: 65_000, exit: 66_300, stop: 64_350, quantity: 100, accountCurrency: "USD", fees: 3.25, leverage: 20 }, BTC_FUT);
    // notional: 65 000 × 100 × 0.001 = 6 500; margin 6 500 ÷ 20 = 325
    expect(r.notional).toBe(6500);
    expect(r.marginUsed).toBe(325);
    // gross: 1 300 × 100 × 0.001 = 130
    expect(r.gross).toBe(130);
    // net: 130 − 3.25 = 126.75
    expect(r.net).toBe(126.75);
    // risk: 650 × 0.1 = 65; R: 126.75 ÷ 65 = 1.95
    expect(r.initialRisk).toBe(65);
    expect(r.realizedR).toBe(1.95);
  });

  it("USDT settlement on a EUR account needs a rate (never invented)", () => {
    const r = calculateCrypto({ ...short, accountCurrency: "EUR", fees: 8.2 }, ETH_PERP);
    expect(r.gross).toBeNull();
    expect(r.net).toBeNull();
    expect(blockingIssues(r.issues, "closed").map((i) => i.field)).toContain("settlementToAccountRate");
    const withRate = calculateCrypto({ ...short, accountCurrency: "EUR", fees: 7.5, settlementToAccountRate: 0.92 }, ETH_PERP);
    // gross 400 USDT × 0.92 = 368 EUR; risk 200 × 0.92 = 184 EUR; net 368 − 7.5 = 360.5; R 360.5 ÷ 184 = 1.95924 → 1.9592
    expect(withRate.gross).toBe(368);
    expect(withRate.initialRisk).toBe(184);
    expect(withRate.net).toBe(360.5);
    expect(withRate.realizedR).toBe(1.9592);
  });
});

describe("inverse (coin-margined)", () => {
  const long = { direction: "long" as const, entry: 50_000, exit: 55_000, stop: 45_000, quantity: 1000 };

  it("BTC P&L and risk on a BTC account", () => {
    const r = calculateCrypto({ ...long, accountCurrency: "BTC", fees: 0 }, BTC_INVERSE);
    // notional: 1 000 × 100 = 100 000 USD
    expect(r.notional).toBe(100_000);
    // gross: 100 000 × (1/50 000 − 1/55 000) = 100 000 × 5 000 ÷ (50 000 × 55 000) = 2/11 = 0.181818… BTC
    expect(r.gross).toBeCloseTo(2 / 11, 8);
    // risk: 100 000 × (1/45 000 − 1/50 000) = 100 000 × 5 000 ÷ 2.25e9 = 2/9 = 0.222… BTC
    expect(r.initialRisk).toBeCloseTo(2 / 9, 8);
    // R: (2/11) ÷ (2/9) = 9/11 = 0.818181… → 0.8182
    expect(r.realizedR).toBe(0.8182);
  });

  it("on a USD account: P&L at the exit price, risk at the stop price, fees in BTC at the exit price", () => {
    const r = calculateCrypto({ ...long, accountCurrency: "USD", leverage: 5 }, BTC_INVERSE);
    // gross: 2/11 BTC × 55 000 = 10 000 USD
    expect(r.gross).toBeCloseTo(10_000, 6);
    // risk: 2/9 BTC × 45 000 = 10 000 USD
    expect(r.initialRisk).toBeCloseTo(10_000, 6);
    // taker fees in BTC: entry 100 000 ÷ 50 000 × 0.0005 = 0.001; exit 100 000 ÷ 55 000 × 0.0005 = 0.000909…;
    // total 0.001909… BTC × 55 000 = 55 + 50 = 105 USD
    // (each BTC fee is rounded to 10 places before conversion: within 1e-6 USD, far below a cent)
    expect(r.fees).toBeCloseTo(105, 4);
    // net: 10 000 − 105 = 9 895; R: 9 895 ÷ 10 000 = 0.9895
    expect(r.net).toBeCloseTo(9895, 4);
    expect(r.realizedR).toBe(0.9895);
    // margin (quote): 100 000 ÷ 5 = 20 000
    expect(r.marginUsed).toBe(20_000);
    expect(r.conversion).toMatchObject({ from: "BTC", to: "USD", rate: 55_000 });
  });

  it("a short profits when the price falls", () => {
    // −1 × 1 000 × 100 × (1/50 000 − 1/40 000) = −100 000 × (−10 000 ÷ 2e9) = +0.5 BTC
    expect(settlementPnl(BTC_INVERSE, "short", 50_000, 40_000, 1000)).toBeCloseTo(0.5, 12);
  });

  it("partial fills use the harmonic mean, so P&L on the averages equals the sum per fill", () => {
    const fills = [
      { side: "entry" as const, price: 50_000, quantity: 500 },
      { side: "entry" as const, price: 60_000, quantity: 500 },
      { side: "exit" as const, price: 66_000, quantity: 1000 },
    ];
    const s = summarizeFills(fills, "inverse");
    // harmonic: 1 000 ÷ (500/50 000 + 500/60 000) = 1 000 ÷ (11/1 200) = 600 000/11 = 54 545.4545…
    // (the arithmetic mean, 55 000, would be wrong here)
    expect(s.averageEntry).toBeCloseTo(600_000 / 11, 6);
    expect(s.averageExit).toBe(66_000);
    // per fill: 500 × 100 × (1/50 000 − 1/66 000) = 8/33; 500 × 100 × (1/60 000 − 1/66 000) = 5/66; sum 21/66 = 7/22 BTC
    const onAverages = settlementPnl(BTC_INVERSE, "long", s.averageEntry as number, s.averageExit as number, s.entryQuantity);
    expect(onAverages).toBeCloseTo(7 / 22, 10);
  });
});

describe("maker/taker fees and fills", () => {
  it("entered maker/taker amounts win over rates; fill fees are added on top", () => {
    const f = resolveCryptoFees(ETH_PERP, { makerFees: 1.2, takerFees: 3.4, fillFees: 0.4 }, "USDT", 3000, 2900, 4);
    // 1.20 + 3.40 + 0.40 = 5.00
    expect(f.total).toBeCloseTo(5, 10);
    expect(f.source).toBe("entered");
  });

  it("rate-estimated maker/taker split matches the hand calculation", () => {
    const f = resolveCryptoFees(ETH_PERP, { entryLiquidity: "maker", exitLiquidity: "taker" }, "USDT", 3000, 2900, 4);
    // maker: 12 000 × 0.0002 = 2.40; taker: 11 600 × 0.0005 = 5.80
    expect(f.makerFees).toBeCloseTo(2.4, 10);
    expect(f.takerFees).toBeCloseTo(5.8, 10);
    expect(f.total).toBeCloseTo(8.2, 10);
    expect(f.source).toBe("rates");
  });

  it("fill fees alone are the fees (rates are not added as well)", () => {
    const f = resolveCryptoFees(ETH_PERP, { fillFees: 6 }, "USDT", 3000, 2900, 4);
    expect(f.total).toBe(6);
    expect(f.source).toBe("fills");
  });

  it("linear partial fills: quantity-weighted averages, fees summed", () => {
    const fills = [
      { side: "entry" as const, price: 100, quantity: 1, fee: 0.1 },
      { side: "entry" as const, price: 104, quantity: 3, fee: 0.3 },
      { side: "exit" as const, price: 110, quantity: 2, fee: 0.2 },
      { side: "exit" as const, price: 112, quantity: 2, fee: 0.25 },
    ];
    const p = resolvePosition({ status: "closed", entry: 0, exit: null, quantity: 0, fills });
    // entry: (1 × 100 + 3 × 104) ÷ 4 = 412 ÷ 4 = 103; exit: (2 × 110 + 2 × 112) ÷ 4 = 444 ÷ 4 = 111
    expect(p.entry).toBe(103);
    expect(p.exit).toBe(111);
    expect(p.quantity).toBe(4);
    // fees: 0.10 + 0.30 + 0.20 + 0.25 = 0.85
    expect(p.fillFees).toBeCloseTo(0.85, 10);
    expect(p.issues).toEqual([]);
    // P&L on averages: (111 − 103) × 4 = 32 = per fill: exits 444 − entries 412 = 32
    expect(settlementPnl(spec({}), "long", p.entry, p.exit as number, p.quantity)).toBeCloseTo(32, 10);
  });

  it("a closed trade whose exits don't add up to its entries is blocked", () => {
    const p = resolvePosition({
      status: "closed",
      entry: 0,
      exit: null,
      quantity: 0,
      quantityPrecision: 3,
      fills: [
        { side: "entry", price: 100, quantity: 2 },
        { side: "exit", price: 110, quantity: 1 },
      ],
    });
    expect(p.issues.map((i) => i.field)).toEqual(["fills"]);
  });

  it("notional for linear and inverse", () => {
    // linear: 2 900 × 4 × 1 = 11 600; inverse: 1 000 × 100 = 100 000 regardless of price
    expect(notional(ETH_PERP, 2900, 4)).toBe(11_600);
    expect(notional(BTC_INVERSE, 12_345, 1000)).toBe(100_000);
  });
});
