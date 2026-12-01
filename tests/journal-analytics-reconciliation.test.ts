import { describe, expect, it } from "vitest";
import { byCurrency, groupBy, isEligible, rDistribution, sortByClose, summarize, type TradeFact } from "@/lib/journal/calc/metrics";
import { convertTotals } from "@/lib/journal/calc/fx";

/**
 * Reconciliation tests: every figure the analytics engine reports is checked
 * against an independent hand calculation on a fixed fixture, not against
 * the engine's own output. Covers: summarize() against hand math, filtering
 * by account/phase reproducing subset totals, R-distribution bins summing
 * to the eligible count, "last N" picking the N most-recently-closed
 * trades, and money never being summed across currencies without a rate.
 */

function t(partial: Omit<Partial<TradeFact>, "closedAt" | "openedAt"> & { id: string; net: number; r?: number; closedAt: string }): TradeFact {
  const { closedAt, ...rest } = partial;
  return {
    accountId: "accA",
    phaseId: "p1",
    instrument: "EURUSD",
    direction: "long",
    status: "closed",
    currency: "USD",
    gross: partial.net,
    commission: 0,
    financing: 0,
    initialRisk: null,
    riskPct: null,
    plannedRr: null,
    r: null,
    ...rest,
    openedAt: new Date(closedAt),
    closedAt: new Date(closedAt),
  };
}

// Eight trades, closing order: win, loss, win, loss, breakeven, win, loss, win.
// accA holds phases p1 (trades 1,2,8) and p2 (trades 3,7); accB holds phase p3 (trades 4,5,6).
const fixture: TradeFact[] = [
  t({ id: "1", net: 100, r: 1, closedAt: "2026-11-01T10:00:00Z", accountId: "accA", phaseId: "p1" }),
  t({ id: "2", net: -50, r: -0.5, closedAt: "2026-11-02T10:00:00Z", accountId: "accA", phaseId: "p1" }),
  t({ id: "3", net: 200, r: 2, closedAt: "2026-11-03T10:00:00Z", accountId: "accA", phaseId: "p2" }),
  t({ id: "4", net: -80, r: -0.8, closedAt: "2026-11-04T10:00:00Z", accountId: "accB", phaseId: "p3" }),
  t({ id: "5", net: 0.01, r: 0.01, closedAt: "2026-11-05T10:00:00Z", accountId: "accB", phaseId: "p3" }), // within breakeven R
  t({ id: "6", net: 150, r: 1.5, closedAt: "2026-11-06T10:00:00Z", accountId: "accB", phaseId: "p3" }),
  t({ id: "7", net: -30, r: -0.3, closedAt: "2026-11-07T10:00:00Z", accountId: "accA", phaseId: "p2" }),
  t({ id: "8", net: 120, r: 1.2, closedAt: "2026-11-08T10:00:00Z", accountId: "accA", phaseId: "p1" }),
];

describe("summarize() reconciles against hand-worked figures", () => {
  const s = summarize(fixture);

  it("counts and rates", () => {
    expect([s.trades, s.wins, s.losses, s.breakevens]).toEqual([8, 4, 3, 1]);
    expect(s.winRate).toBeCloseTo((4 / 7) * 100, 2);
    expect(s.lossRate).toBeCloseTo((3 / 7) * 100, 2);
    expect(s.breakevenRate).toBeCloseTo((1 / 8) * 100, 2);
  });

  it("net, gross profit/loss and profit factor", () => {
    expect(s.net).toBeCloseTo(410.01, 2);
    expect(s.grossProfit).toBeCloseTo(100 + 200 + 0.01 + 150 + 120, 2); // every positive net, breakevens included
    expect(s.grossLoss).toBeCloseTo(-50 - 80 - 30, 2);
    expect(s.profitFactor).toBeCloseTo(s.grossProfit / Math.abs(s.grossLoss), 2);
  });

  it("expectancy and average R", () => {
    expect(s.expectancy).toBeCloseTo(410.01 / 8, 2);
    const rs = [1, -0.5, 2, -0.8, 0.01, 1.5, -0.3, 1.2];
    expect(s.totalR).toBeCloseTo(rs.reduce((a, b) => a + b, 0), 2);
    expect(s.averageR).toBeCloseTo(rs.reduce((a, b) => a + b, 0) / rs.length, 2);
  });

  it("closed-trade drawdown is the largest peak-to-trough fall of cumulative net, in closing order", () => {
    // Cumulative net after each trade: 100, 50, 250, 170, 170.01, 320.01, 290.01, 410.01.
    // Peaks of 100 then 250 then 320.01; the worst fall is 250 → 170 = 80 (after trade 4).
    expect(s.maxDrawdown).toBeCloseTo(80, 2);
  });

  it("streaks: a breakeven ends neither, and both max streaks here are 1 (strict alternation)", () => {
    expect(s.maxWinStreak).toBe(1);
    expect(s.maxLossStreak).toBe(1);
    // Closing order ends on a win (trade 8), so the open streak is 1 win.
    expect(s.currentStreak).toEqual({ type: "win", count: 1 });
  });
});

describe("filtering by account/phase reproduces subset totals", () => {
  it("per-account groups sum back to the unfiltered net", () => {
    const byAccount = groupBy(fixture, (x) => x.accountId);
    const accA = byAccount.find((g) => g.key === "accA")!;
    const accB = byAccount.find((g) => g.key === "accB")!;

    const handA = summarize(fixture.filter((x) => x.accountId === "accA"));
    const handB = summarize(fixture.filter((x) => x.accountId === "accB"));
    expect(accA.summary.net).toBeCloseTo(handA.net, 2);
    expect(accB.summary.net).toBeCloseTo(handB.net, 2);
    expect(accA.summary.trades + accB.summary.trades).toBe(fixture.length);
    expect(Math.round((accA.summary.net + accB.summary.net) * 100) / 100).toBeCloseTo(summarize(fixture).net, 2);
  });

  it("per-phase groups sum back to the unfiltered net", () => {
    const byPhase = groupBy(fixture, (x) => x.phaseId);
    const total = byPhase.reduce((s, g) => s + g.summary.net, 0);
    expect(Math.round(total * 100) / 100).toBeCloseTo(summarize(fixture).net, 2);
    for (const phaseId of ["p1", "p2", "p3"]) {
      const group = byPhase.find((g) => g.key === phaseId)!;
      const hand = summarize(fixture.filter((x) => x.phaseId === phaseId));
      expect(group.summary.net).toBeCloseTo(hand.net, 2);
      expect(group.summary.trades).toBe(hand.trades);
    }
  });
});

describe("R-multiple distribution", () => {
  it("every eligible trade with an R lands in exactly one bucket, so the buckets sum to the eligible count", () => {
    const buckets = rDistribution(fixture);
    const total = buckets.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(fixture.filter(isEligible).length);
    expect(total).toBe(8);
  });

  it("buckets match a hand count", () => {
    const buckets = rDistribution(fixture);
    const of = (key: string) => buckets.find((b) => b.key === key)?.count ?? 0;
    expect(of("≤ −2R")).toBe(0);
    expect(of("−2R to −1R")).toBe(0);
    expect(of("−1R to 0R")).toBe(3); // -0.5, -0.8, -0.3
    expect(of("0R")).toBe(0);
    expect(of("0R to 1R")).toBe(1); // 0.01
    expect(of("1R to 2R")).toBe(3); // 1, 1.5, 1.2
    expect(of("2R to 3R")).toBe(1); // 2
    expect(of("≥ 3R")).toBe(0);
  });
});

describe('"last N trades" picks the N most-recently-closed eligible trades', () => {
  const many: TradeFact[] = Array.from({ length: 12 }, (_, i) =>
    t({ id: `m${i + 1}`, net: (i + 1) * 10, r: 0.1 * (i + 1), closedAt: `2026-10-${String(i + 1).padStart(2, "0")}T12:00:00Z` }),
  );

  it("slicing the N most recent by close time matches a hand-picked subset", () => {
    const lastFive = sortByClose(many.filter(isEligible)).slice(-5);
    expect(lastFive.map((x) => x.id)).toEqual(["m8", "m9", "m10", "m11", "m12"]);
    expect(summarize(lastFive).net).toBeCloseTo(80 + 90 + 100 + 110 + 120, 2);
  });

  it("an out-of-range trade (not in the last N) is excluded from the total", () => {
    const lastFive = sortByClose(many.filter(isEligible)).slice(-5);
    expect(lastFive.some((x) => x.id === "m1")).toBe(false);
  });
});

describe("money is never summed across currencies without a manual rate", () => {
  const mixed: TradeFact[] = [
    t({ id: "u1", net: 100, closedAt: "2026-11-01T10:00:00Z", currency: "USD" }),
    t({ id: "e1", net: 40, closedAt: "2026-11-02T10:00:00Z", currency: "EUR" }),
    t({ id: "u2", net: 25, closedAt: "2026-11-03T10:00:00Z", currency: "USD" }),
  ];

  it("byCurrency keeps each currency's trades and total separate", () => {
    const grouped = byCurrency(mixed);
    expect([...grouped.keys()].sort()).toEqual(["EUR", "USD"]);
    expect(summarize(grouped.get("USD")!).net).toBeCloseTo(125, 2);
    expect(summarize(grouped.get("EUR")!).net).toBeCloseTo(40, 2);
  });

  it("convertTotals leaves a currency with no rate out of the combined total, listed as missing", () => {
    const totals = [...byCurrency(mixed)].map(([currency, list]) => ({ currency, amount: summarize(list).net }));
    const converted = convertTotals(totals, "USD", [{ from: "USD", to: "USD", rate: 1, asOf: "2026-11-01" }]);
    expect(converted.missing).toEqual(["EUR"]);
    // Only the USD part (125) is convertible; EUR is never guessed into the total.
    expect(converted.total).toBeCloseTo(125, 2);
  });

  it("once a rate is supplied, the other currency is included and the method says how", () => {
    const totals = [...byCurrency(mixed)].map(([currency, list]) => ({ currency, amount: summarize(list).net }));
    const converted = convertTotals(totals, "USD", [
      { from: "USD", to: "USD", rate: 1, asOf: "2026-11-01" },
      { from: "EUR", to: "USD", rate: 1.08, asOf: "2026-11-01" },
    ]);
    expect(converted.missing).toEqual([]);
    expect(converted.total).toBeCloseTo(125 + 40 * 1.08, 2);
    expect(converted.method).toMatch(/Converted to USD/);
  });
});
