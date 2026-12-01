import { describe, expect, it } from "vitest";
import { grossFromNet } from "@/lib/journal/calc/common";
import { calculateCrypto, type CryptoSpec, settlementPnl } from "@/lib/journal/calc/crypto";
import { economics } from "@/lib/journal/calc/economics";
import { summarizeFills } from "@/lib/journal/calc/fills";
import { calculateForex, EURUSD_SPEC, pipValueQuote, pips } from "@/lib/journal/calc/forex";
import { convertTotals, findRate } from "@/lib/journal/calc/fx";
import { balanceDrawdown, daily, equityCurve, rDistribution, summarize, type TradeFact } from "@/lib/journal/calc/metrics";
import { evaluatePhase, parseRules } from "@/lib/journal/calc/rules";
import { forexSession, monthEnd, tradingDay, weekStart } from "@/lib/journal/calc/time";

describe("EURUSD calculations", () => {
  const base = { direction: "long" as const, entry: 1.085, exit: 1.0875, stop: 1.083, target: 1.09, lots: 1, accountCurrency: "USD", balanceAtEntry: 100_000 };

  it("works out a long in a USD account: pips, gross, costs, risk, R and planned R:R", () => {
    const r = calculateForex({ ...base, commission: 7, swap: -1.5 });
    expect(r.pips).toBe(25);
    expect(r.gross).toBe(250);
    expect(r.net).toBe(241.5); // 250 − 7 commission − 1.50 swap paid
    expect(r.initialRisk).toBe(200); // 20 pips × $10
    expect(r.riskPct).toBe(0.2);
    expect(r.realizedR).toBe(1.2075);
    expect(r.plannedRR).toBe(2.5);
    expect(r.pipValue).toBe(10);
    expect(r.issues).toEqual([]);
  });

  it("works out a losing short", () => {
    const r = calculateForex({ direction: "short", entry: 1.1, exit: 1.102, stop: 1.103, lots: 0.5, accountCurrency: "USD" });
    expect(r.pips).toBe(-20);
    expect(r.gross).toBe(-100);
    expect(r.initialRisk).toBe(150);
    expect(r.realizedR).toBe(-0.6667);
  });

  it("values standard, mini and micro lots", () => {
    expect(pipValueQuote(1, EURUSD_SPEC)).toBe(10);
    expect(pipValueQuote(0.1, EURUSD_SPEC)).toBe(1);
    expect(pipValueQuote(0.01, EURUSD_SPEC)).toBe(0.1);
    expect(pips("long", 1.1, 1.10005, 0.0001)).toBe(0.5);
  });

  it("converts USD P&L into a EUR account at the closing price", () => {
    const r = calculateForex({ ...base, accountCurrency: "EUR" });
    expect(r.gross).toBeCloseTo(250 / 1.0875, 6);
    expect(r.conversion).toMatchObject({ from: "USD", to: "EUR" });
  });

  it("needs a rate for an account in neither EUR nor USD, and never guesses one", () => {
    const missing = calculateForex({ ...base, accountCurrency: "GBP" });
    expect(missing.gross).toBeNull();
    expect(missing.net).toBeNull();
    expect(missing.issues.map((i) => i.field)).toContain("quoteToAccountRate");
    const withRate = calculateForex({ ...base, accountCurrency: "GBP", quoteToAccountRate: 0.79 });
    expect(withRate.gross).toBe(197.5);
  });

  it("uses the broker's P&L when entered, and handles breakeven", () => {
    expect(calculateForex({ ...base, manualGross: 248.3, commission: 7 }).net).toBe(241.3);
    expect(calculateForex({ ...base, exit: 1.085 }).gross).toBe(0);
  });

  it("keeps a broker's final P&L exactly as typed, with or without costs", () => {
    const costs = { commission: 7, financing: -1.5 };
    const r = calculateForex({ ...base, commission: 7, swap: -1.5, manualGross: grossFromNet(241.5, costs) });
    expect(r.net).toBe(241.5);
    expect(r.gross).toBe(250);
    expect(calculateForex({ ...base, manualGross: grossFromNet(-120, {}) }).net).toBe(-120);
  });

  it("rejects a stop on the wrong side instead of inventing a risk", () => {
    const r = calculateForex({ ...base, stop: 1.087 });
    expect(r.initialRisk).toBeNull();
    expect(r.realizedR).toBeNull();
    expect(r.issues.map((i) => i.field)).toContain("stopLoss");
  });
});

describe("crypto calculations", () => {
  const perp: CryptoSpec = { marketType: "perpetual", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1, takerFeeRate: 0.0005, makerFeeRate: 0.0002 };

  it("works out a linear perpetual long with taker fees and funding", () => {
    const r = calculateCrypto({ direction: "long", entry: 60_000, exit: 61_000, stop: 59_000, quantity: 0.5, accountCurrency: "USDT", funding: -3.2, leverage: 10, balanceAtEntry: 50_000 }, perp);
    expect(r.gross).toBe(500);
    expect(r.fees).toBe(30.25); // 30,000 × 0.05% + 30,500 × 0.05%
    expect(r.feeSource).toBe("rates");
    expect(r.net).toBe(466.55);
    expect(r.initialRisk).toBe(500);
    expect(r.realizedR).toBe(0.9331);
    expect(r.notional).toBe(30_000);
    expect(r.marginUsed).toBe(3_000);
    expect(r.riskPct).toBe(1);
  });

  it("works out a short, and entered fees win over the rates", () => {
    const r = calculateCrypto({ direction: "short", entry: 61_000, exit: 60_000, quantity: 0.5, accountCurrency: "USDT", fees: 12 }, perp);
    expect(r.gross).toBe(500);
    expect(r.net).toBe(488);
    expect(r.feeSource).toBe("entered");
  });

  it("applies the contract multiplier for futures and CFDs", () => {
    const futures: CryptoSpec = { ...perp, marketType: "futures", contractSize: 0.1, settlementCurrency: "USD", quoteCurrency: "USD", takerFeeRate: null, makerFeeRate: null };
    expect(calculateCrypto({ direction: "long", entry: 60_000, exit: 60_500, quantity: 2, accountCurrency: "USD" }, futures).gross).toBe(100);
    const cfd: CryptoSpec = { ...futures, marketType: "cfd", contractSize: 1 };
    expect(calculateCrypto({ direction: "short", entry: 3_000, exit: 2_900, quantity: 3, accountCurrency: "USD" }, cfd).gross).toBe(300);
  });

  it("works out an inverse (coin-margined) contract, settled in BTC and converted at the exit price", () => {
    const inverse: CryptoSpec = { marketType: "perpetual", contractType: "inverse", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "BTC", contractSize: 1 };
    expect(settlementPnl(inverse, "long", 50_000, 55_000, 10_000)).toBeCloseTo(0.0181818182, 9);
    const r = calculateCrypto({ direction: "long", entry: 50_000, exit: 55_000, quantity: 10_000, accountCurrency: "USD", leverage: 10 }, inverse);
    expect(r.gross).toBe(1000);
    expect(r.notional).toBe(10_000);
    expect(r.marginUsed).toBe(1_000);
    expect(r.conversion?.method).toContain("exit price");
  });

  it("never lets leverage change the P&L or the risk", () => {
    const a = calculateCrypto({ direction: "long", entry: 60_000, exit: 61_000, stop: 59_500, quantity: 0.5, accountCurrency: "USDT", leverage: 1 }, perp);
    const b = calculateCrypto({ direction: "long", entry: 60_000, exit: 61_000, stop: 59_500, quantity: 0.5, accountCurrency: "USDT", leverage: 100 }, perp);
    expect(b.gross).toBe(a.gross);
    expect(b.initialRisk).toBe(a.initialRisk);
  });

  it("refuses a spot short, and a settlement currency it cannot convert", () => {
    const spot: CryptoSpec = { ...perp, marketType: "spot" };
    expect(calculateCrypto({ direction: "short", entry: 100, exit: 90, quantity: 1, accountCurrency: "USDT" }, spot).issues.map((i) => i.field)).toContain("direction");
    const r = calculateCrypto({ direction: "long", entry: 100, exit: 110, quantity: 1, accountCurrency: "EUR" }, perp);
    expect(r.gross).toBeNull();
    expect(r.issues.map((i) => i.field)).toContain("settlementToAccountRate");
    expect(calculateCrypto({ direction: "long", entry: 100, exit: 110, quantity: 1, accountCurrency: "EUR", settlementToAccountRate: 0.9 }, perp).gross).toBe(9);
    // A USD account takes USDT at par.
    expect(calculateCrypto({ direction: "long", entry: 100, exit: 110, quantity: 1, accountCurrency: "USD" }, perp).gross).toBe(10);
  });
});

describe("partial fills", () => {
  it("averages linear fills by quantity", () => {
    const s = summarizeFills([
      { side: "entry", price: 100, quantity: 1, fee: 0.1 },
      { side: "entry", price: 110, quantity: 1, fee: 0.1 },
      { side: "exit", price: 120, quantity: 1.5 },
    ]);
    expect(s.averageEntry).toBe(105);
    expect(s.averageExit).toBe(120);
    expect(s.openQuantity).toBe(0.5);
    expect(s.fees).toBe(0.2);
  });

  it("averages inverse fills harmonically, so P&L on the average equals P&L per fill", () => {
    const inverse: CryptoSpec = { marketType: "perpetual", contractType: "inverse", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "BTC", contractSize: 1 };
    const s = summarizeFills(
      [
        { side: "entry", price: 50_000, quantity: 100 },
        { side: "entry", price: 40_000, quantity: 100 },
      ],
      "inverse",
    );
    const perFill = settlementPnl(inverse, "long", 50_000, 60_000, 100) + settlementPnl(inverse, "long", 40_000, 60_000, 100);
    expect(settlementPnl(inverse, "long", s.averageEntry as number, 60_000, 200)).toBeCloseTo(perFill, 9);
  });
});

function fact(id: string, net: number | null, r: number | null, at: string, extra: Partial<TradeFact> = {}): TradeFact {
  return {
    id,
    accountId: "a",
    phaseId: "p",
    instrument: "EURUSD",
    direction: "long",
    status: "closed",
    openedAt: new Date(new Date(at).getTime() - 3_600_000),
    closedAt: new Date(at),
    currency: "USD",
    net,
    gross: net,
    commission: 0,
    financing: 0,
    initialRisk: r === null || net === null ? null : Math.abs(net / r),
    riskPct: 1,
    r,
    plannedRr: 2,
    ...extra,
  };
}

describe("performance metrics", () => {
  const trades = [
    fact("1", 100, 1, "2026-11-02T10:00:00Z", { followedRules: true }),
    fact("2", 200, 2, "2026-11-03T10:00:00Z", { followedRules: true }),
    fact("3", -50, -0.5, "2026-11-04T10:00:00Z", { followedRules: false }),
    fact("4", -100, -1, "2026-11-05T10:00:00Z"),
    fact("5", 0.5, 0.01, "2026-11-06T10:00:00Z"),
    fact("open", null, null, "2026-11-07T10:00:00Z", { status: "open" }),
    fact("cancelled", -10, null, "2026-11-07T11:00:00Z", { status: "cancelled" }),
  ];

  it("counts wins, losses and breakevens, and leaves open and cancelled trades out", () => {
    const s = summarize(trades);
    expect([s.trades, s.wins, s.losses, s.breakevens]).toEqual([5, 2, 2, 1]);
    expect(s.winRate).toBe(50);
    expect(s.breakevenRate).toBe(20);
  });

  it("works out profit factor, expectancy, averages, streaks and drawdown", () => {
    const s = summarize(trades);
    expect(s.net).toBe(150.5);
    expect(s.grossProfit).toBe(300.5);
    expect(s.grossLoss).toBe(-150);
    expect(s.profitFactor).toBe(2);
    expect(s.expectancy).toBe(30.1);
    expect(s.averageWin).toBe(150);
    expect(s.averageLoss).toBe(-75);
    expect(s.averageR).toBe(0.3);
    expect(s.totalR).toBe(1.51);
    expect(s.maxWinStreak).toBe(2);
    expect(s.maxLossStreak).toBe(2);
    expect(s.maxDrawdown).toBe(150); // peak 300 → 150
    expect(s.ruleAdherence).toBe(66.7);
  });

  it("reports no profit factor without losses, rather than infinity", () => {
    expect(summarize([fact("1", 100, 1, "2026-11-02T10:00:00Z")]).profitFactor).toBeNull();
    expect(summarize([]).winRate).toBeNull();
  });

  it("builds the equity curve, daily rows, R distribution and balance drawdown", () => {
    expect(equityCurve(trades).map((p) => p.cumulative)).toEqual([100, 300, 250, 150, 150.5]);
    const days = daily(trades, (t) => (t.closedAt as Date).toISOString().slice(0, 10));
    expect(days).toHaveLength(5);
    expect(days[2]).toMatchObject({ date: "2026-11-04", net: -50, losses: 1 });
    expect(rDistribution(trades).find((b) => b.key === "1R to 2R")?.count).toBe(1);
    expect(balanceDrawdown(trades, 10_000)).toMatchObject({ amount: 150, peak: 10_300, lowest: 10_000 });
  });
});

describe("prop-firm rules", () => {
  const rules = parseRules({
    profitTarget: { kind: "percent", value: 10 },
    dailyLoss: { kind: "percent", value: 5 },
    maxDrawdown: { kind: "percent", value: 10, mode: "static" },
    minTradingDays: 4,
  });
  const day = (d: string, net: number, id = d) => fact(id, net, null, `${d}T12:00:00Z`);

  it("tracks a two-step phase 1 to its target, warning near the daily limit", () => {
    const e = evaluatePhase({ rules, startingBalance: 100_000, trades: [day("2026-11-02", 3000), day("2026-11-03", -4500), day("2026-11-04", 6000), day("2026-11-05", 6000)] });
    const by = Object.fromEntries(e.checks.map((c) => [c.key, c]));
    expect(by.profitTarget).toMatchObject({ status: "met", value: 10_500, limit: 10_000 });
    expect(by.dailyLoss.status).toBe("warning"); // 4,500 of 5,000
    expect(by.maxDrawdown.status).toBe("ok");
    expect(by.minTradingDays.status).toBe("met");
    expect(e.overall).toBe("target_reached");
    expect(e.note).toContain("not verified");
  });

  it("flags a daily-loss breach on closed trades", () => {
    const e = evaluatePhase({ rules, startingBalance: 100_000, trades: [day("2026-11-02", -5200)] });
    expect(e.checks.find((c) => c.key === "dailyLoss")?.status).toBe("breached");
    expect(e.overall).toBe("breached");
  });

  it("distinguishes static, trailing and end-of-day trailing drawdown", () => {
    const sameDay = [fact("a", 6000, null, "2026-11-02T10:00:00Z"), fact("b", -5500, null, "2026-11-02T14:00:00Z")];
    const nextDay = [fact("a", 6000, null, "2026-11-02T10:00:00Z"), fact("b", -5500, null, "2026-11-03T14:00:00Z")];
    const dd = (mode: "static" | "trailing" | "eod_trailing", trades: TradeFact[]) =>
      evaluatePhase({ rules: parseRules({ maxDrawdown: { kind: "percent", value: 5, mode } }), startingBalance: 100_000, trades }).checks[0].status;
    expect(dd("static", sameDay)).not.toBe("breached");
    expect(dd("trailing", sameDay)).toBe("breached");
    expect(dd("eod_trailing", sameDay)).not.toBe("breached");
    expect(dd("eod_trailing", nextDay)).toBe("breached");
  });

  it("checks manual equity readings separately and labels them", () => {
    const e = evaluatePhase({ rules, startingBalance: 100_000, trades: [], snapshots: [{ takenAt: new Date(), balance: 95_000, equity: 89_000 }] });
    const snap = e.checks.find((c) => c.key === "maxDrawdownSnapshots");
    expect(snap).toMatchObject({ status: "breached", basis: "manual_snapshot" });
  });

  it("checks consistency, instruments and position size", () => {
    const e = evaluatePhase({
      rules: parseRules({ consistency: { maxDayShareOfProfitPct: 40 }, allowedInstruments: ["EURUSD"], maxPositionSize: 2 }),
      startingBalance: 100_000,
      trades: [day("2026-11-02", 8000), { ...day("2026-11-03", 2000), instrument: "GBPUSD", quantity: 3 }],
    });
    const by = Object.fromEntries(e.checks.map((c) => [c.key, c]));
    expect(by.consistency).toMatchObject({ status: "warning", value: 80 });
    expect(by.allowedInstruments.status).toBe("breached");
    expect(by.maxPositionSize.status).toBe("breached");
  });

  it("drops unreadable stored rules instead of guessing", () => {
    expect(parseRules({ profitTarget: { kind: "percent", value: -5 } })).toEqual(parseRules({}));
  });
});

describe("prop-firm economics", () => {
  it("separates costs, cash received and payouts not yet paid", () => {
    const [usd] = economics([
      { kind: "purchase", amount: 500, currency: "USD" },
      { kind: "reset", amount: 100, currency: "usd" },
      { kind: "refund", amount: 500, currency: "USD" },
      { kind: "payout_requested", amount: 2500, currency: "USD" },
      { kind: "payout_received", amount: 2000, currency: "USD" },
    ]);
    expect(usd).toMatchObject({ costs: 600, cashIn: 2500, netCashFlow: 1900, roi: 316.7, payoutsRequested: 2500 });
  });

  it("keeps currencies apart", () => {
    expect(economics([{ kind: "purchase", amount: 1, currency: "USD" }, { kind: "purchase", amount: 1, currency: "EUR" }])).toHaveLength(2);
  });
});

describe("reporting currency", () => {
  const rates = [{ from: "EUR", to: "USD", rate: 1.1, asOf: "2026-11-01" }];
  it("converts with entered rates only and lists what it cannot convert", () => {
    const c = convertTotals(
      [
        { currency: "USD", amount: 100 },
        { currency: "EUR", amount: 100 },
        { currency: "GBP", amount: 50 },
      ],
      "USD",
      rates,
    );
    expect(c.total).toBe(210);
    expect(c.missing).toEqual(["GBP"]);
    expect(findRate(rates, "USD", "EUR")?.rate).toBeCloseTo(1 / 1.1, 10);
    expect(findRate(rates, "EUR", "USD", "2026-10-31")).toBeNull();
  });
});

describe("time zones and sessions", () => {
  it("places EURUSD entries in their session, following daylight saving", () => {
    expect(forexSession(new Date("2026-07-15T13:30:00Z"))).toBe("overlap");
    expect(forexSession(new Date("2026-01-15T13:30:00Z"))).toBe("overlap");
    expect(forexSession(new Date("2026-07-15T08:00:00Z"))).toBe("london");
    expect(forexSession(new Date("2026-07-15T18:00:00Z"))).toBe("new_york");
    expect(forexSession(new Date("2026-07-15T02:00:00Z"))).toBe("asia");
    expect(forexSession(new Date("2026-07-15T22:30:00Z"))).toBe("off");
  });

  it("assigns trading days around a reset time and finds week and month bounds", () => {
    expect(tradingDay(new Date("2026-07-15T22:30:00Z"), "America/New_York", "17:00")).toBe("2026-07-15");
    expect(tradingDay(new Date("2026-07-15T20:00:00Z"), "America/New_York", "17:00")).toBe("2026-07-14");
    expect(weekStart("2026-11-21")).toBe("2026-11-16");
    expect(monthEnd("2026-02-10")).toBe("2026-02-28");
  });
});

describe("stablecoin settlement on a USD account", () => {
  it("counts USDT as 1 USD unless a rate is entered", async () => {
    const { settlementToAccount } = await import("@/lib/journal/calc/crypto");
    const spec = { marketType: "perpetual", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USDT", settlementCurrency: "USDT", contractSize: 1 } as const;
    expect(settlementToAccount(25, spec as never, "USD", 92500)).toEqual({ value: 25, rate: 1, method: "USDT counted as 1 USD" });
    expect(settlementToAccount(25, spec as never, "USD", 92500, 0.999)?.value).toBeCloseTo(24.975, 6);
    expect(settlementToAccount(25, spec as never, "EUR", 92500)).toBeNull();
  });
});

describe("typed crypto pairs", () => {
  it("splits common spellings and falls back to the account currency", async () => {
    const { guessCryptoPair } = await import("@/lib/journal/calc/crypto");
    expect(guessCryptoPair("ethusd")).toEqual({ symbol: "ETHUSD", baseAsset: "ETH", quoteCurrency: "USD" });
    expect(guessCryptoPair("SOL/USDT")).toEqual({ symbol: "SOLUSDT", baseAsset: "SOL", quoteCurrency: "USDT" });
    expect(guessCryptoPair("XRP-USD-PERP")?.symbol).toBe("XRPUSD");
    expect(guessCryptoPair("PEPEUSDT.P")?.baseAsset).toBe("PEPE");
    expect(guessCryptoPair("doge", "USD")).toEqual({ symbol: "DOGEUSD", baseAsset: "DOGE", quoteCurrency: "USD" });
    expect(guessCryptoPair("<script>")).toBeNull();
  });
});
