/**
 * Regression tests for the financial-accuracy fixes (review of 2026-12). Every
 * expected figure is worked out by hand in the comment next to it; each test
 * uses the exact input that used to give the wrong answer.
 */
import { describe, expect, it } from "vitest";
import { blockingIssues, round, totalsByKey } from "@/lib/journal/calc/common";
import { calculateCrypto, resolveCryptoFees, type CryptoSpec } from "@/lib/journal/calc/crypto";
import { resolvePosition } from "@/lib/journal/calc/fills";
import { calculateForex, EURUSD_SPEC } from "@/lib/journal/calc/forex";
import { completeTotal, convertTotals } from "@/lib/journal/calc/fx";
import { equityCurve, outcome, type TradeFact } from "@/lib/journal/calc/metrics";
import { evaluatePhase, parseRules } from "@/lib/journal/calc/rules";
import { tradingDay, weekStart } from "@/lib/journal/calc/time";
import { buildCalendarGrid, buildCombinedCalendarGrid } from "@/lib/journal/server/calendar";
import { rollupTrades } from "@/lib/journal/server/analytics";

const T = (id: string, net: number, closed: string, r: number | null = null): TradeFact => ({
  id,
  accountId: "a",
  phaseId: null,
  instrument: "EURUSD",
  direction: "long",
  status: "closed",
  openedAt: new Date(closed),
  closedAt: new Date(closed),
  currency: "USD",
  net,
  gross: net,
  commission: 0,
  financing: 0,
  initialRisk: null,
  riskPct: null,
  r,
  plannedRr: null,
});

/* 1. Partial exits ---------------------------------------------------------- */
describe("fix 1: a closed trade's exit fills must match its entry fills", () => {
  const partial = [
    { side: "entry" as const, price: 1.1, quantity: 2 },
    { side: "exit" as const, price: 1.11, quantity: 1 },
  ];

  it("refuses 2 lots in at 1.1000 and 1 lot out at 1.1100 as closed (used to give net 2000)", () => {
    const pos = resolvePosition({ status: "closed", entry: 1.1, exit: 1.11, quantity: 2, fills: partial, quantityPrecision: 2 });
    expect(pos.issues).toHaveLength(1);
    expect(pos.issues[0].field).toBe("fills");
    expect(pos.issues[0].message).toMatch(/Exit fills total 1 but the position is 2/);
    expect(blockingIssues(pos.issues, "closed")).toHaveLength(1);
  });

  it("closes the full size at the exit average when the fills match: 2 in at 1.1000, 1 + 1 out at 1.1100/1.1200", () => {
    const pos = resolvePosition({
      status: "closed",
      entry: 1.1,
      exit: 1.11,
      quantity: 2,
      fills: [
        { side: "entry", price: 1.1, quantity: 2 },
        { side: "exit", price: 1.11, quantity: 1 },
        { side: "exit", price: 1.12, quantity: 1 },
      ],
      quantityPrecision: 2,
    });
    expect(pos.issues).toEqual([]);
    expect(pos.exit).toBeCloseTo(1.115, 10);
    // (1.115 − 1.1) × 2 lots × 100 000 = 3000 = 1000 (first lot) + 2000 (second lot)
    expect(calculateForex({ direction: "long", entry: pos.entry, exit: pos.exit, lots: pos.quantity, accountCurrency: "USD" }, EURUSD_SPEC).net).toBe(3000);
  });

  it("accepts a match within the instrument's quantity precision (2 places: 1.004 = 1.00)", () => {
    const pos = resolvePosition({
      status: "closed",
      entry: 1.1,
      exit: 1.11,
      quantity: 1,
      fills: [
        { side: "entry", price: 1.1, quantity: 1 },
        { side: "exit", price: 1.11, quantity: 1.004 },
      ],
      quantityPrecision: 2,
    });
    expect(pos.issues).toEqual([]);
  });

  it("keeps an open trade's exit empty, and flags exit fills that already cover the whole position", () => {
    const open = resolvePosition({ status: "open", entry: 1.1, exit: null, quantity: 2, fills: partial, quantityPrecision: 2 });
    expect(open.exit).toBeNull();
    expect(open.issues).toEqual([]);
    const full = resolvePosition({ status: "open", entry: 1.1, exit: null, quantity: 1, fills: [{ side: "entry", price: 1.1, quantity: 1 }, { side: "exit", price: 1.11, quantity: 1 }] });
    expect(full.issues[0]?.field).toBe("fills");
  });
});

/* 2. Fill fees -------------------------------------------------------------- */
describe("fix 2: fill fees are counted, on top of entered fees, never twice", () => {
  it("returns the fills' fees from resolvePosition (3 + 4 = 7)", () => {
    const pos = resolvePosition({
      status: "closed",
      entry: 1.1,
      exit: 1.11,
      quantity: 1,
      fills: [
        { side: "entry", price: 1.1, quantity: 1, fee: 3 },
        { side: "exit", price: 1.11, quantity: 1, fee: 4 },
      ],
    });
    expect(pos.fillFees).toBe(7);
  });

  const perp: CryptoSpec = { marketType: "perpetual", contractType: "linear", baseAsset: "TEST", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1, makerFeeRate: 0.0002, takerFeeRate: 0.0005 };

  it("adds fill fees to an entered crypto total: 2 entered + 1.5 from fills = 3.5", () => {
    const f = resolveCryptoFees(perp, { fees: 2, fillFees: 1.5 }, "USDT", 100, 110, 10);
    expect(f).toMatchObject({ total: 3.5, takerFees: 2, makerFees: 0, fillFees: 1.5, source: "entered" });
  });

  it("uses the fill fees alone when nothing is entered (no rate estimate on top)", () => {
    // Rates alone would add 0.5 + 0.55 = 1.05; with fill fees of 1.5 the total is 1.5, not 2.55.
    const f = resolveCryptoFees(perp, { fillFees: 1.5 }, "USDT", 100, 110, 10);
    expect(f).toMatchObject({ total: 1.5, fillFees: 1.5, source: "fills" });
    expect(resolveCryptoFees(perp, {}, "USDT", 100, 110, 10).total).toBeCloseTo(1.05, 10);
  });
});

/* 3. Simultaneous closes ---------------------------------------------------- */
describe("fix 3: drawdown walks every trade, even two closing in the same second", () => {
  it("start 100 000, static 5% (floor 95 000), two −3000 at the same instant → 94 000 → breached", () => {
    const ev = evaluatePhase({
      rules: parseRules({ maxDrawdown: { kind: "percent", value: 5, mode: "static" } }),
      startingBalance: 100_000,
      trades: [T("a", -3000, "2026-11-10T10:00:00Z"), T("b", -3000, "2026-11-10T10:00:00Z")],
    });
    const dd = ev.checks.find((c) => c.key === "maxDrawdown");
    expect(dd?.status).toBe("breached");
    expect(dd?.value).toBe(94_000);
    expect(ev.overall).toBe("breached");
  });
});

/* 5. Daily loss ------------------------------------------------------------- */
describe("fix 5: daily loss uses the lowest closed balance inside the day", () => {
  it("−6000 then +3000 on one day with a 5000 limit → breached (the day only ended −3000)", () => {
    const ev = evaluatePhase({
      rules: parseRules({ dailyLoss: { kind: "amount", value: 5000 } }),
      startingBalance: 100_000,
      trades: [T("a", -6000, "2026-11-10T10:00:00Z"), T("b", 3000, "2026-11-10T14:00:00Z")],
    });
    const c = ev.checks[0];
    expect(c.status).toBe("breached");
    expect(c.value).toBe(-6000);
    expect(c.basis).toBe("closed_trades");
    expect(ev.note).toMatch(/closed trades/);
  });

  it("−3000, +3000, −1000 → deepest point −3000 → 60% of 5000, ok", () => {
    const ev = evaluatePhase({
      rules: parseRules({ dailyLoss: { kind: "amount", value: 5000 } }),
      startingBalance: 100_000,
      trades: [T("a", -3000, "2026-11-10T09:00:00Z"), T("b", 3000, "2026-11-10T10:00:00Z"), T("c", -1000, "2026-11-10T11:00:00Z")],
    });
    expect(ev.checks[0]).toMatchObject({ status: "ok", value: -3000, progressPct: 60 });
  });

  it("measures each day from its own reference balance", () => {
    // Day 1: +10 000 → 110 000. Day 2: −5400 then +1000; dip 5400 below 110 000.
    const trades = [T("a", 10_000, "2026-11-09T10:00:00Z"), T("b", -5400, "2026-11-10T10:00:00Z"), T("c", 1000, "2026-11-10T11:00:00Z")];
    // 5% of the day's start (110 000) = 5500 > 5400 → not breached.
    const dayBasis = evaluatePhase({ rules: parseRules({ dailyLoss: { kind: "percent", value: 5, basis: "day_start_balance" } }), startingBalance: 100_000, trades });
    expect(dayBasis.checks[0].status).not.toBe("breached");
    // 5% of the phase start (100 000) = 5000 ≤ 5400 → breached.
    const startBasis = evaluatePhase({ rules: parseRules({ dailyLoss: { kind: "percent", value: 5, basis: "starting_balance" } }), startingBalance: 100_000, trades });
    expect(startBasis.checks[0].status).toBe("breached");
  });
});

/* 4 + 10. Calculation issues that block ------------------------------------- */
describe("fixes 4 and 10: blocking vs informational issues; fees never silently zero", () => {
  const spot: CryptoSpec = { marketType: "spot", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1 };
  const perp: CryptoSpec = { marketType: "perpetual", contractType: "linear", baseAsset: "TEST", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1, makerFeeRate: 0.0002, takerFeeRate: 0.0005 };

  it("a spot short and a stop on the wrong side block the save", () => {
    const short = calculateCrypto({ direction: "short", entry: 100, exit: 90, quantity: 1, accountCurrency: "USDT" }, spot);
    expect(blockingIssues(short.issues, "closed").map((i) => i.field)).toContain("direction");
    const stop = calculateForex({ direction: "long", entry: 1.1, exit: 1.11, stop: 1.12, lots: 1, accountCurrency: "USD" });
    expect(blockingIssues(stop.issues, "closed").map((i) => i.field)).toEqual(["stopLoss"]);
  });

  it("a missing quote→account rate blocks a closed trade but not a cancelled one", () => {
    // EURUSD on a GBP account: neither base nor quote, no rate entered → no P&L.
    const r = calculateForex({ direction: "long", entry: 1.1, exit: 1.11, lots: 1, accountCurrency: "GBP" });
    expect(r.net).toBeNull();
    expect(blockingIssues(r.issues, "closed").map((i) => i.field)).toEqual(["quoteToAccountRate"]);
    expect(blockingIssues(r.issues, "cancelled")).toEqual([]);
  });

  it("risk that can't be valued on an open trade is informational only", () => {
    const r = calculateForex({ direction: "long", entry: 1.1, stop: 1.09, lots: 1, accountCurrency: "GBP" });
    expect(r.initialRisk).toBeNull();
    expect(r.issues).toEqual([expect.objectContaining({ field: "quoteToAccountRate", severity: "info" })]);
    expect(blockingIssues(r.issues, "open")).toEqual([]);
  });

  it("USDT rate fees on a EUR account with no rate and a manual P&L ask for a rate instead of becoming 0", () => {
    // Taker 0.05% of 1000 + 1100 notional = 1.05 USDT, no USDT→EUR rate.
    const f = resolveCryptoFees(perp, {}, "EUR", 100, 110, 10);
    expect(f.issues).toEqual([expect.objectContaining({ field: "fees" })]);
    expect(f.issues[0].message).toMatch(/USDT→EUR rate, or enter the fees in EUR/);
    expect(blockingIssues(f.issues, "closed")).toHaveLength(1);
    const calc = calculateCrypto({ direction: "long", entry: 100, exit: 110, quantity: 10, accountCurrency: "EUR", manualGross: 50 }, perp);
    expect(calc.issues.map((i) => i.field)).toContain("fees");
    // With a rate the fees are valued: 1.05 × 0.9 = 0.945 EUR.
    expect(resolveCryptoFees(perp, { settlementToAccountRate: 0.9 }, "EUR", 100, 110, 10)).toMatchObject({ total: 0.945, issues: [] });
    // Fees entered in the account currency need no rate.
    expect(resolveCryptoFees(perp, { fees: 1 }, "EUR", 100, 110, 10)).toMatchObject({ total: 1, issues: [] });
  });
});

/* 6. Calendar breakeven ----------------------------------------------------- */
describe("fix 6: the calendar uses outcome() with the saved breakeven settings", () => {
  it("honours breakevenAmount for a trade with no R (+3 with a 5 threshold is breakeven)", () => {
    const opts = { breakevenR: 0.05, breakevenAmount: 5 };
    const grid = buildCalendarGrid(2026, 11, [{ tradeDate: "2026-11-10", net: 3, r: null }], new Set(), opts);
    const day = grid.weeks.flatMap((w) => w.days).find((d) => d.date === "2026-11-10")!;
    expect(day).toMatchObject({ wins: 0, breakevens: 1 });
    expect(outcome({ net: 3, r: null }, opts)).toBe("breakeven");
  });

  it("honours breakevenR (0.08R is breakeven with a 0.1R threshold, a win with the default 0.05R)", () => {
    const at = (opts: { breakevenR: number; breakevenAmount: number }) =>
      buildCalendarGrid(2026, 11, [{ tradeDate: "2026-11-10", net: 8, r: 0.08 }], new Set(), opts).monthTotal;
    expect(at({ breakevenR: 0.1, breakevenAmount: 0 })).toMatchObject({ wins: 0, breakevens: 1 });
    expect(at({ breakevenR: 0.05, breakevenAmount: 0 })).toMatchObject({ wins: 1, breakevens: 0 });
    const combined = buildCombinedCalendarGrid(2026, 11, [{ tradeDate: "2026-11-10", net: 8, currency: "USD", r: 0.08 }], new Set(), { breakevenR: 0.1, breakevenAmount: 0 });
    expect(combined.monthTotal).toMatchObject({ wins: 0, breakevens: 1 });
  });
});

/* 7. Partial converted totals ----------------------------------------------- */
describe("fix 7: a converted total is shown only when every currency has a rate", () => {
  it("USD 100 + EUR 50 to USD with no EUR rate → no total (the partial 100 is never shown), EUR listed", () => {
    const c = convertTotals([{ currency: "USD", amount: 100 }, { currency: "EUR", amount: 50 }], "USD", []);
    expect(c.missing).toEqual(["EUR"]);
    expect(completeTotal(c)).toBeNull();
    // With EURUSD 1.08: 100 + 54 = 154.
    const full = convertTotals([{ currency: "USD", amount: 100 }, { currency: "EUR", amount: 50 }], "USD", [{ from: "EUR", to: "USD", rate: 1.08, asOf: "2026-11-01" }]);
    expect(completeTotal(full)).toBe(154);
  });
});

/* 8. Trading-day reset ------------------------------------------------------ */
describe("fix 8: the trading day follows the local wall clock across DST", () => {
  const NY = "America/New_York";
  it("8 Mar 2026 (clocks forward) 17:30 EDT with a 17:00 reset → 2026-03-08 (was 2026-03-07)", () => {
    expect(tradingDay(new Date("2026-03-08T21:30:00Z"), NY, "17:00")).toBe("2026-03-08");
    // 16:59 EDT is still the previous trading day.
    expect(tradingDay(new Date("2026-03-08T20:59:00Z"), NY, "17:00")).toBe("2026-03-07");
  });

  it("1 Nov 2026 (clocks back) 16:30 EST with a 17:00 reset → 2026-10-31 (was 2026-11-01)", () => {
    expect(tradingDay(new Date("2026-11-01T21:30:00Z"), NY, "17:00")).toBe("2026-10-31");
    // 17:00 EST starts the 1 Nov trading day.
    expect(tradingDay(new Date("2026-11-01T22:00:00Z"), NY, "17:00")).toBe("2026-11-01");
  });

  it("a 00:00 reset is the plain local date, on both sides of midnight and on DST nights", () => {
    expect(tradingDay(new Date("2026-03-08T05:30:00Z"), NY, "00:00")).toBe("2026-03-08"); // 00:30 EST
    expect(tradingDay(new Date("2026-03-08T04:59:00Z"), NY, "00:00")).toBe("2026-03-07"); // 23:59 EST
    expect(tradingDay(new Date("2026-03-08T07:30:00Z"), NY, "00:00")).toBe("2026-03-08"); // 03:30 EDT
    expect(tradingDay(new Date("2026-11-01T05:30:00Z"), NY, "00:00")).toBe("2026-11-01"); // 01:30 EDT
    expect(tradingDay(new Date("2026-11-01T06:30:00Z"), NY, "00:00")).toBe("2026-11-01"); // 01:30 EST (repeated hour)
    expect(tradingDay(new Date("2026-03-08T00:00:00Z"))).toBe("2026-03-08");
  });
});

/* 9. Rounding drift --------------------------------------------------------- */
describe("fix 9: totals are summed first and rounded once", () => {
  it("3 × 10.125 USD = 30.375 → 30.38 (stepwise rounding gave 30.39)", () => {
    let stepwise = 0;
    for (let i = 0; i < 3; i++) stepwise = round(stepwise + 10.125, 2);
    expect(stepwise).toBe(30.39);
    expect(totalsByKey([10.125, 10.125, 10.125], () => "USD", (v) => v)).toEqual({ USD: 30.38 });
  });

  it("the equity curve's last point equals the rounded sum: 10 × 0.005 = 0.05 (stepwise gave 0.10)", () => {
    const trades = Array.from({ length: 10 }, (_, i) => T(`t${i}`, 0.005, `2026-11-10T10:0${i}:00Z`));
    expect(equityCurve(trades).at(-1)?.cumulative).toBe(0.05);
  });

  it("calendar week and month totals add the trades, not the rounded days: 3 days × 10.125 → 30.38", () => {
    const grid = buildCalendarGrid(
      2026,
      11,
      ["2026-11-10", "2026-11-11", "2026-11-12"].map((tradeDate) => ({ tradeDate, net: 10.125, r: null })),
      new Set(),
    );
    expect(grid.monthTotal.net).toBe(30.38);
    expect(grid.weeks.find((w) => w.days.some((d) => d.date === "2026-11-10"))?.total.net).toBe(30.38);
  });
});

/* 11. Weekly / monthly R ---------------------------------------------------- */
describe("fix 11: weekly and monthly R are totals over the trades", () => {
  it("Monday +2R and −1R, Tuesday +1R → week 2R (summing daily averages gave 0.5 + 1 = 1.5R)", () => {
    const rows = [
      { date: "2026-11-02", net: 200, r: 2 },
      { date: "2026-11-02", net: -100, r: -1 },
      { date: "2026-11-03", net: 100, r: 1 },
    ];
    expect(weekStart("2026-11-02")).toBe("2026-11-02");
    expect(rollupTrades(rows, weekStart)).toEqual([{ period: "2026-11-02", net: 200, trades: 3, r: 2 }]);
    expect(rollupTrades(rows, (d) => `${d.slice(0, 7)}-01`)).toEqual([{ period: "2026-11-01", net: 200, trades: 3, r: 2 }]);
  });
});
