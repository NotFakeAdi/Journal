/**
 * Metrics and report regression suite (lib/journal/calc/metrics.ts, fx.ts, time.ts, lib/journal/reports.ts).
 *
 * Every expected figure is worked out by hand in the comment next to it. Conventions:
 *   win rate        wins ÷ (wins + losses); breakevens (|R| ≤ 0.05 by default) are excluded
 *   profit factor   Σ positive net ÷ |Σ negative net|; null (shown "—") with no losses
 *   expectancy      net ÷ eligible trades
 *   drawdown        largest fall of cumulative CLOSED-trade net from its running peak (start 0)
 *   streaks         breakevens end neither a win nor a loss streak
 *   currencies      never mixed; combined only with manual rates for every currency
 */
import { describe, expect, it } from "vitest";
import { completeTotal, convertTotals } from "@/lib/journal/calc/fx";
import { balanceDrawdown, byCurrency, outcome, summarize } from "@/lib/journal/calc/metrics";
import { addDays, tradingDay, weekdayOf } from "@/lib/journal/calc/time";
import { defaultReviewPeriod, monthlyReport, periodState, reviewReport, type ReviewTrade, weekBounds, weeklyReport } from "@/lib/journal/reports";

let seq = 0;
function trade(net: number, r: number | null, closedAt: string, over: Partial<ReviewTrade> = {}): ReviewTrade {
  seq += 1;
  const closed = new Date(closedAt);
  return {
    id: `t${String(seq).padStart(3, "0")}`,
    accountId: "acc-1",
    phaseId: null,
    instrument: "EURUSD",
    direction: "long",
    status: "closed",
    openedAt: new Date(closed.getTime() - 3_600_000),
    closedAt: closed,
    currency: "USD",
    net,
    gross: net,
    commission: 0,
    financing: 0,
    initialRisk: r === null ? null : 100,
    riskPct: null,
    r,
    plannedRr: null,
    tradeDate: closedAt.slice(0, 10),
    assetClass: "forex",
    ...over,
  };
}

/** Seven USD trades closed on consecutive days, risk 100 each: W, L, BE, L, L, W, W. */
function seven(): ReviewTrade[] {
  return [
    trade(200, 2, "2026-11-02T12:00:00Z"),
    trade(-100, -1, "2026-11-03T12:00:00Z"),
    trade(2, 0.02, "2026-11-04T12:00:00Z"),
    trade(-100, -1, "2026-11-05T12:00:00Z"),
    trade(-50, -0.5, "2026-11-06T12:00:00Z"),
    trade(300, 3, "2026-11-07T12:00:00Z"),
    trade(150, 1.5, "2026-11-08T12:00:00Z"),
  ];
}

describe("summary metrics", () => {
  const s = summarize(seven());

  it("win rate excludes breakevens", () => {
    // wins: +200, +300, +150 = 3; losses: −100, −100, −50 = 3; breakeven: R 0.02 ≤ 0.05 = 1
    expect([s.wins, s.losses, s.breakevens, s.trades]).toEqual([3, 3, 1, 7]);
    // 3 ÷ (3 + 3) = 50%  (not 3 ÷ 7 = 42.86%)
    expect(s.winRate).toBe(50);
    // breakeven rate: 1 ÷ 7 = 14.2857 → 14.29
    expect(s.breakevenRate).toBe(14.29);
  });

  it("total and average R, expectancy, profit factor", () => {
    // R: 2 − 1 + 0.02 − 1 − 0.5 + 3 + 1.5 = 4.02; average 4.02 ÷ 7 = 0.5743 → 0.57
    expect(s.totalR).toBe(4.02);
    expect(s.averageR).toBe(0.57);
    // net: 200 − 100 + 2 − 100 − 50 + 300 + 150 = 402; expectancy 402 ÷ 7 = 57.4286 → 57.43
    expect(s.net).toBe(402);
    expect(s.expectancy).toBe(57.43);
    // gross profit: 200 + 2 + 300 + 150 = 652; gross loss: −250; PF 652 ÷ 250 = 2.608 → 2.61
    expect(s.grossProfit).toBe(652);
    expect(s.grossLoss).toBe(-250);
    expect(s.profitFactor).toBe(2.61);
    // average win (650 ÷ 3) = 216.67; average loss (−250 ÷ 3) = −83.33
    expect(s.averageWin).toBe(216.67);
    expect(s.averageLoss).toBe(-83.33);
    expect(s.largestWin).toBe(300);
    expect(s.largestLoss).toBe(-100);
  });

  it("closed-trade drawdown", () => {
    // cumulative: 200, 100, 102, 2, −48, 252, 402; peak 200 → trough −48: 248
    expect(s.maxDrawdown).toBe(248);
    const b = balanceDrawdown(seven(), 10_000);
    // balances: 10 200, 10 100, 10 102, 10 002, 9 952, 10 252, 10 402
    // 248 from the 10 200 peak: 248 ÷ 10 200 × 100 = 2.4314 → 2.43
    expect(b).toEqual({ amount: 248, pct: 2.43, lowest: 9952, peak: 10_402 });
  });

  it("streaks: a breakeven ends neither", () => {
    // W | L, (BE), L, L | W, W  → longest loss streak 3, longest win streak 2, current win 2
    expect(s.maxLossStreak).toBe(3);
    expect(s.maxWinStreak).toBe(2);
    expect(s.currentStreak).toEqual({ type: "win", count: 2 });
  });

  it("order is by close time, not input order", () => {
    const shuffled = seven().reverse();
    expect(summarize(shuffled).maxDrawdown).toBe(248);
  });

  it("profit factor is null (shown \"—\") when there are no losses", () => {
    const wins = summarize([trade(100, 1, "2026-11-02T12:00:00Z"), trade(50, 0.5, "2026-11-03T12:00:00Z")]);
    expect(wins.profitFactor).toBeNull();
    expect(wins.profitFactor === null ? "—" : String(wins.profitFactor)).toBe("—");
    // with no trades at all, rates are null rather than 0
    const none = summarize([]);
    expect(none.winRate).toBeNull();
    expect(none.expectancy).toBeNull();
    expect(none.profitFactor).toBeNull();
  });

  it("breakeven boundary and amount-based breakeven without R", () => {
    expect(outcome({ r: 0.05, net: 5 })).toBe("breakeven");
    expect(outcome({ r: 0.0501, net: 5 })).toBe("win");
    expect(outcome({ r: null, net: 3 }, { breakevenAmount: 5 })).toBe("breakeven");
    expect(outcome({ r: null, net: -6 }, { breakevenAmount: 5 })).toBe("loss");
  });

  it("open and cancelled trades are not counted", () => {
    const list = [...seven(), trade(999, 9.99, "2026-11-09T12:00:00Z", { status: "open" }), trade(-999, null, "2026-11-09T13:00:00Z", { status: "cancelled" })];
    expect(summarize(list).trades).toBe(7);
    expect(summarize(list).net).toBe(402);
  });
});

describe("currencies", () => {
  const mixed = () => [
    ...seven(),
    trade(150, 1.5, "2026-11-03T15:00:00Z", { currency: "EUR" }),
    trade(-50, -0.5, "2026-11-04T15:00:00Z", { currency: "EUR" }),
  ];

  it("byCurrency keeps money per currency", () => {
    const groups = byCurrency(mixed());
    // USD: 402 (above); EUR: 150 − 50 = 100
    expect(summarize(groups.get("USD") ?? []).net).toBe(402);
    expect(summarize(groups.get("EUR") ?? []).net).toBe(100);
  });

  it("combined totals with manual rates; a missing rate gives no total", () => {
    const rates = [{ from: "EUR", to: "USD", rate: 1.08, asOf: "2026-11-01" }];
    const c = convertTotals([{ currency: "USD", amount: 402 }, { currency: "EUR", amount: 100 }], "USD", rates);
    // 402 + 100 × 1.08 = 402 + 108 = 510
    expect(c.total).toBe(510);
    expect(completeTotal(c)).toBe(510);

    // an inverted rate: USD→EUR 0.9 means EUR→USD 1 ÷ 0.9 = 1.1111…; 100 × 1.1111 = 111.11; total 513.11
    const inv = convertTotals([{ currency: "USD", amount: 402 }, { currency: "EUR", amount: 100 }], "USD", [{ from: "USD", to: "EUR", rate: 0.9, asOf: "2026-11-01" }]);
    expect(inv.total).toBe(513.11);

    const missing = convertTotals([{ currency: "USD", amount: 402 }, { currency: "GBP", amount: 80 }], "USD", rates);
    expect(missing.missing).toEqual(["GBP"]);
    expect(completeTotal(missing)).toBeNull();
  });

  it("a combined review converts only when every currency has a rate", () => {
    const today = "2026-11-20";
    // The breakeven settings are passed explicitly, as lib/journal/server/reviews.ts does (see the
    // SUSPECTED BUG test below for what happens when they are omitted).
    const base = { today, reportingCurrency: "USD", breakevenR: 0.05, breakevenAmount: 0 };
    const withRate = reviewReport(mixed(), "weekly", "combined", "2026-11-02", { ...base, fxRates: [{ from: "EUR", to: "USD", rate: 1.08, asOf: "2026-11-01" }] });
    expect(withRate.overall.pnl.map((p) => [p.currency, p.net])).toEqual([
      ["EUR", 100],
      ["USD", 402],
    ]);
    // 402 + 100 × 1.08 = 510
    expect(withRate.overall.converted?.total).toBe(510);
    expect(withRate.overall.conversionMissing).toEqual([]);
    // win rate over both currencies: wins 3 + 1 = 4, losses 3 + 1 = 4 → 50%
    expect(withRate.overall.winRate).toBe(50);
    // EUR PF: 150 ÷ 50 = 3; EUR drawdown: cumulative 150, 100 → 50
    expect(withRate.overall.profitFactor.find((p) => p.currency === "EUR")?.value).toBe(3);
    expect(withRate.overall.closedTradeDrawdown).toEqual([
      { currency: "EUR", amount: 50 },
      { currency: "USD", amount: 248 },
    ]);

    const noRate = reviewReport(mixed(), "weekly", "combined", "2026-11-02", { ...base, fxRates: [] });
    expect(noRate.overall.converted).toBeNull();
    expect(noRate.overall.conversionMissing).toEqual(["EUR"]);

    // a rate dated after the period is not used (latest on or before the period end, 2026-11-08)
    const lateRate = reviewReport(mixed(), "weekly", "combined", "2026-11-02", { ...base, fxRates: [{ from: "EUR", to: "USD", rate: 1.08, asOf: "2026-11-10" }] });
    expect(lateRate.overall.converted).toBeNull();
  });
});

describe("SUSPECTED BUG: reviewReport without breakeven options", () => {
  // reviewReport builds `metric = { breakevenR: opts.breakevenR, breakevenAmount: opts.breakevenAmount }`;
  // when the caller omits them those keys are present with the value undefined, and outcome()'s
  // `{ ...DEFAULT_METRIC_OPTIONS, ...opts }` then overwrites the 0.05 R default with undefined, so
  // |0.02| <= undefined is false and the breakeven trade is counted as a win.
  // Hand calculation (seven() trades): wins 3, losses 3, breakeven 1 → win rate 3 ÷ 6 = 50%.
  // Observed: wins 4, losses 3 → 4 ÷ 7 = 57.14%, while report.breakeven still says r = 0.05.
  // Production (lib/journal/server/reviews.ts) always passes the settings, so it is latent.
  // Was a known bug (undefined options erased the 0.05 default); fixed in calc/metrics.ts metricOptions().
  it("counts the R 0.02 trade as a breakeven when the options are omitted (default 0.05)", () => {
    const r = reviewReport(seven(), "weekly", "forex", "2026-11-02", { today: "2026-11-20" });
    expect(r.breakeven.r).toBe(0.05);
    expect([r.overall.wins, r.overall.losses, r.overall.breakevens]).toEqual([3, 3, 1]);
    expect(r.overall.winRate).toBe(50);
  });
});

describe("weekly and monthly reports", () => {
  it("a Monday–Sunday week", () => {
    // 2026-11-11 is a Wednesday → week Mon 9 Nov – Sun 15 Nov
    expect(weekdayOf("2026-11-11")).toBe(2);
    expect(weekBounds("2026-11-11")).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    expect(weekBounds("2026-11-15")).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    expect(weekBounds("2026-11-16")).toEqual({ from: "2026-11-16", to: "2026-11-22" });

    const list = [
      trade(-40, -0.4, "2026-11-08T22:00:00Z"), // Sunday before: excluded
      trade(100, 1, "2026-11-09T09:00:00Z"), // Monday: included
      trade(-50, -0.5, "2026-11-12T09:00:00Z"),
      trade(120, 1.2, "2026-11-15T20:00:00Z"), // Sunday: included
      trade(70, 0.7, "2026-11-16T01:00:00Z"), // next Monday: excluded
    ];
    const w = weeklyReport(list, "2026-11-11");
    // in the week: +100, −50, +120 → net 170, R 1 − 0.5 + 1.2 = 1.7, win rate 2 ÷ 3 = 66.67
    expect(w.trades).toBe(3);
    expect(w.byCurrency[0].summary.net).toBe(170);
    expect(w.netR).toBe(1.7);
    expect(w.winRate).toBe(66.67);
    expect(w.tradingDays).toBe(3);
  });

  it("a Saturday review is provisional: runs to today, cannot be completed", () => {
    const today = "2026-11-14"; // Saturday
    expect(weekdayOf(today)).toBe(5);
    expect(defaultReviewPeriod("weekly", today)).toEqual({ kind: "weekly", start: "2026-11-09", end: "2026-11-15" });
    // on a Friday the default is the last ended week
    expect(defaultReviewPeriod("weekly", "2026-11-13")).toEqual({ kind: "weekly", start: "2026-11-02", end: "2026-11-08" });
    expect(periodState({ start: "2026-11-09", end: "2026-11-15" }, today)).toEqual({ status: "provisional", asOf: today, canComplete: false });
    expect(periodState({ start: "2026-11-09", end: "2026-11-15" }, "2026-11-16")).toEqual({ status: "ended", asOf: "2026-11-15", canComplete: true });

    const list = [
      trade(100, 1, "2026-11-10T10:00:00Z"),
      trade(-30, -0.3, "2026-11-14T10:00:00Z"), // today: included
      trade(500, 5, "2026-11-15T10:00:00Z"), // tomorrow (Sunday): never included before it happens
    ];
    const r = reviewReport(list, "weekly", "forex", "2026-11-09", { today });
    expect(r.status).toBe("provisional");
    expect(r.asOf).toBe(today);
    // 100 − 30 = 70; R 1 − 0.3 = 0.7
    expect(r.overall.trades).toBe(2);
    expect(r.overall.pnl[0].net).toBe(70);
    expect(r.overall.totalR).toBe(0.7);
  });

  it("a month that spans a daylight-saving change (October 2026, London clocks back on Sun 25 Oct)", () => {
    expect(weekdayOf("2026-10-25")).toBe(6);
    const tz = "Europe/London";
    // 2026-10-24T23:30Z is 00:30 BST on 25 Oct; 2026-10-25T23:30Z is 23:30 GMT on 25 Oct: same trade date
    expect(tradingDay(new Date("2026-10-24T23:30:00Z"), tz)).toBe("2026-10-25");
    expect(tradingDay(new Date("2026-10-25T23:30:00Z"), tz)).toBe("2026-10-25");
    // 2026-10-26T00:30Z is 00:30 GMT on Monday 26 Oct
    expect(tradingDay(new Date("2026-10-26T00:30:00Z"), tz)).toBe("2026-10-26");
    // a 17:00 New York reset follows the wall clock across the US change (1 Nov 2026):
    // 2026-10-29T21:30Z = 17:30 EDT → 29 Oct; 2026-11-02T21:30Z = 16:30 EST → before the reset → 1 Nov
    expect(tradingDay(new Date("2026-10-29T21:30:00Z"), "America/New_York", "17:00")).toBe("2026-10-29");
    expect(tradingDay(new Date("2026-11-02T21:30:00Z"), "America/New_York", "17:00")).toBe("2026-11-01");

    const at = (iso: string, net: number, r: number) => trade(net, r, iso, { tradeDate: tradingDay(new Date(iso), tz) });
    const list = [
      at("2026-10-01T10:00:00Z", 100, 1), // Thu 1 Oct, week 1
      at("2026-10-24T23:30:00Z", -50, -0.5), // 25 Oct local, week 4
      at("2026-10-25T23:30:00Z", 80, 0.8), // 25 Oct local, week 4
      at("2026-10-26T00:30:00Z", 40, 0.4), // 26 Oct, week 5
      at("2026-10-31T23:30:00Z", 999, 9.99), // 31 Oct 23:30 GMT: still October
      at("2026-11-01T00:30:00Z", -999, -9.99), // 1 Nov: excluded
    ];
    const m = reviewReport(list, "monthly", "forex", "2026-10-01", { today: "2026-11-03" });
    expect(m.status).toBe("ended");
    // October: 100 − 50 + 80 + 40 + 999 = 1 169; R 1 − 0.5 + 0.8 + 0.4 + 9.99 = 11.69
    expect(m.overall.trades).toBe(5);
    expect(m.overall.pnl[0].net).toBe(1169);
    expect(m.overall.totalR).toBe(11.69);
    // weeks (Mon–Sun) clipped to the month: 1–4, 5–11, 12–18, 19–25, 26–31 Oct
    const weeks = m.monthly?.weeks ?? [];
    expect(weeks.map((w) => [w.from, w.to, w.trades])).toEqual([
      ["2026-10-01", "2026-10-04", 1],
      ["2026-10-05", "2026-10-11", 0],
      ["2026-10-12", "2026-10-18", 0],
      ["2026-10-19", "2026-10-25", 2],
      ["2026-10-26", "2026-10-31", 2],
    ]);
    expect(weeks[0].clipped).toBe(true);
    expect(weeks[3].clipped).toBe(false);
    // week 4 R: −0.5 + 0.8 = 0.3; week 5 R: 0.4 + 9.99 = 10.39
    expect(weeks[3].r).toBe(0.3);
    expect(weeks[4].r).toBe(10.39);
    // trend: cumulative R 1, 1, 1, 1.3, 11.69
    expect(m.monthly?.trend.map((t) => t.cumulativeR)).toEqual([1, 1, 1, 1.3, 11.69]);
    expect(m.monthly?.bestWeek?.from).toBe("2026-10-26");
    expect(m.monthly?.worstWeek?.from).toBe("2026-10-19");

    // the legacy monthly report agrees on the same trades
    const legacy = monthlyReport(list, "2026-10-15");
    expect(legacy.from).toBe("2026-10-01");
    expect(legacy.to).toBe("2026-10-31");
    expect(legacy.trades).toBe(5);
    expect(legacy.netR).toBe(11.69);
    expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
  });
});
