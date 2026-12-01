/**
 * Review report engine (lib/journal/reports.ts → reviewReport and the period
 * helpers). Every expected figure below is calculated by hand in the comment
 * next to it.
 */
import { describe, expect, it } from "vitest";
import {
  defaultReviewPeriod,
  isPeriodStart,
  periodLabel,
  periodState,
  rangeLabel,
  reviewPeriod,
  reviewReport,
  shiftPeriod,
  todayKey,
  type ReviewTrade,
} from "@/lib/journal/reports";

let seq = 0;
function trade(p: Partial<ReviewTrade> & { tradeDate: string; net: number | null }): ReviewTrade {
  seq += 1;
  const id = p.id ?? `t${String(seq).padStart(3, "0")}`;
  return {
    id,
    accountId: "acc1",
    phaseId: null,
    instrument: "EURUSD",
    direction: "long",
    status: "closed",
    openedAt: new Date(`${p.tradeDate}T10:00:00Z`),
    closedAt: new Date(`${p.tradeDate}T12:00:00Z`),
    currency: "USD",
    gross: p.net,
    commission: 0,
    financing: 0,
    initialRisk: null,
    riskPct: null,
    r: null,
    plannedRr: null,
    assetClass: "forex",
    setups: [],
    strategies: [],
    mistakes: [],
    ...p,
  };
}

const BE = { breakevenR: 0.05, breakevenAmount: 0 };

describe("review periods", () => {
  it("weeks run Monday–Sunday; Sunday 23:59 and Monday 00:00 fall in different weeks", () => {
    expect(reviewPeriod("weekly", "2026-11-15")).toEqual({ kind: "weekly", start: "2026-11-09", end: "2026-11-15" });
    expect(reviewPeriod("weekly", "2026-11-16")).toEqual({ kind: "weekly", start: "2026-11-16", end: "2026-11-22" });
    // 23:59 Sunday and 00:00 Monday in New York (UTC−5 in November).
    const sunday = todayKey(new Date("2026-11-16T04:59:00Z"), "America/New_York");
    const monday = todayKey(new Date("2026-11-16T05:00:00Z"), "America/New_York");
    expect(sunday).toBe("2026-11-15");
    expect(monday).toBe("2026-11-16");
    expect(reviewPeriod("weekly", sunday).start).toBe("2026-11-09");
    expect(reviewPeriod("weekly", monday).start).toBe("2026-11-16");
  });

  it("the week under review is provisional on Saturday and Sunday and ends only on Monday", () => {
    const week = reviewPeriod("weekly", "2026-11-09");
    expect(periodState(week, "2026-11-14")).toEqual({ status: "provisional", asOf: "2026-11-14", canComplete: false }); // Saturday
    expect(periodState(week, "2026-11-15")).toEqual({ status: "provisional", asOf: "2026-11-15", canComplete: false }); // Sunday
    expect(periodState(week, "2026-11-16")).toEqual({ status: "ended", asOf: "2026-11-15", canComplete: true }); // Monday
    expect(periodState(week, "2026-11-08")).toEqual({ status: "future", asOf: null, canComplete: false });
  });

  it("month end and leap day", () => {
    expect(reviewPeriod("monthly", "2026-11-30")).toEqual({ kind: "monthly", start: "2026-11-01", end: "2026-11-30" });
    expect(periodState(reviewPeriod("monthly", "2026-11-30"), "2026-11-30").status).toBe("provisional");
    expect(periodState(reviewPeriod("monthly", "2026-11-30"), "2026-12-01").status).toBe("ended");
    expect(reviewPeriod("monthly", "2024-02-10").end).toBe("2024-02-29");
    expect(reviewPeriod("monthly", "2026-02-10").end).toBe("2026-02-28");
    expect(reviewPeriod("weekly", "2024-02-29")).toEqual({ kind: "weekly", start: "2024-02-26", end: "2024-03-03" });
    expect(shiftPeriod("monthly", "2024-01-01", 1)).toEqual({ kind: "monthly", start: "2024-02-01", end: "2024-02-29" });
    expect(shiftPeriod("monthly", "2026-01-01", -1).start).toBe("2025-12-01");
    expect(shiftPeriod("monthly", "2026-12-01", 1).start).toBe("2027-01-01");
    expect(shiftPeriod("weekly", "2026-11-09", -1).start).toBe("2026-11-02");
  });

  it("validates period starts and labels periods", () => {
    expect(isPeriodStart("weekly", "2026-11-09")).toBe(true);
    expect(isPeriodStart("weekly", "2026-11-10")).toBe(false);
    expect(isPeriodStart("monthly", "2026-11-01")).toBe(true);
    expect(isPeriodStart("monthly", "2026-11-02")).toBe(false);
    expect(isPeriodStart("monthly", "2026-02-30")).toBe(false);
    expect(periodLabel("weekly", "2026-11-09", "2026-11-15")).toBe("Week of 9–15 Nov 2026");
    expect(periodLabel("weekly", "2026-10-26", "2026-11-01")).toBe("Week of 26 Oct – 1 Nov 2026");
    expect(periodLabel("weekly", "2025-12-29", "2026-01-04")).toBe("Week of 29 Dec 2025 – 4 Jan 2026");
    expect(periodLabel("monthly", "2026-11-01", "2026-11-30")).toBe("November 2026");
    expect(rangeLabel("2026-11-01", "2026-11-01")).toBe("1 Nov");
  });

  it("new reviews default to the current week on the weekend, otherwise the last ended week", () => {
    expect(defaultReviewPeriod("weekly", "2026-11-14").start).toBe("2026-11-09"); // Saturday
    expect(defaultReviewPeriod("weekly", "2026-11-15").start).toBe("2026-11-09"); // Sunday
    expect(defaultReviewPeriod("weekly", "2026-11-16").start).toBe("2026-11-09"); // Monday → the week just ended
    expect(defaultReviewPeriod("weekly", "2026-11-13").start).toBe("2026-11-02"); // Friday → last week
    expect(defaultReviewPeriod("monthly", "2026-11-24").start).toBe("2026-11-01"); // last 7 days of November
    expect(defaultReviewPeriod("monthly", "2026-11-23").start).toBe("2026-10-01");
  });
});

describe("weekly review report (hand-calculated)", () => {
  const trades: ReviewTrade[] = [
    // Previous week: only used to find mistakes repeated in consecutive weeks.
    trade({ id: "p1", tradeDate: "2026-11-03", net: -50, r: -0.5, mistakes: ["Moved stop"] }),
    trade({ id: "a", tradeDate: "2026-11-09", net: 200, r: 2, session: "london", setups: ["Breakout"], planFollowed: "yes", followedRules: true, executionRating: 4, disciplineRating: 5 }),
    trade({ id: "b", tradeDate: "2026-11-10", net: -100, r: -1, direction: "short", session: "new_york", setups: ["Breakout"], planFollowed: "no", followedRules: false, executionRating: 2, disciplineRating: 2, mistakes: ["Moved stop", "FOMO"] }),
    trade({ id: "c", tradeDate: "2026-11-11", net: 3, r: 0.03, session: "overlap", setups: ["Range"], planFollowed: "partial", followedRules: true, executionRating: 3, mistakes: ["FOMO"] }),
    trade({ id: "d", tradeDate: "2026-11-12", net: 150, r: 1.5, session: "asia", setups: ["Range"], planFollowed: "yes", followedRules: true, executionRating: 5, disciplineRating: 4 }),
    trade({ id: "open", tradeDate: "2026-11-12", net: null, status: "open", r: null }),
    trade({ id: "cancelled", tradeDate: "2026-11-13", net: 0, status: "cancelled" }),
    trade({ id: "next", tradeDate: "2026-11-16", net: 500, r: 5 }),
  ];
  const report = reviewReport(trades, "weekly", "forex", "2026-11-09", { ...BE, today: "2026-11-20" });

  it("counts only closed trades with a net P&L inside the week", () => {
    expect(report.status).toBe("ended");
    expect(report.asOf).toBe("2026-11-15");
    const o = report.overall;
    expect(o.trades).toBe(4);
    expect(o.wins).toBe(2); // a, d
    expect(o.losses).toBe(1); // b
    expect(o.breakevens).toBe(1); // c: |0.03R| ≤ 0.05R
    expect(o.winRate).toBe(66.67); // 2 ÷ (2 + 1)
    expect(o.totalR).toBe(2.53); // 2 − 1 + 0.03 + 1.5
    expect(o.averageR).toBe(0.63); // 2.53 ÷ 4 = 0.6325
    expect(o.tradingDays).toBe(4);
    expect(o.pnl).toEqual([{ currency: "USD", trades: 4, net: 253, grossProfit: 353, grossLoss: -100, commission: 0, financing: 0 }]);
    expect(o.expectancy).toEqual([{ currency: "USD", value: 63.25, trades: 4 }]); // 253 ÷ 4
    expect(o.profitFactor).toEqual([{ currency: "USD", value: 3.53 }]); // 353 ÷ 100
    // Cumulative 200 → 100 → 103 → 253: peak 200, trough 100.
    expect(o.closedTradeDrawdown).toEqual([{ currency: "USD", amount: 100 }]);
    expect(o.converted).toBeNull();
  });

  it("ranks trades, setups and instruments by R", () => {
    const p = report.performance;
    expect(p.tradeBasis).toEqual({ by: "r", currency: null });
    expect(p.bestTrade?.id).toBe("a");
    expect(p.worstTrade?.id).toBe("b");
    // Breakout: 2 − 1 = 1R; Range: 0.03 + 1.5 = 1.53R.
    expect(p.bestSetup).toMatchObject({ key: "Range", trades: 2, score: 1.53 });
    expect(p.worstSetup).toMatchObject({ key: "Breakout", trades: 2, score: 1 });
    expect(p.setupMinSample).toBe(1);
    expect(p.bestInstrument).toMatchObject({ key: "EURUSD", trades: 4 });
    expect(p.long).toMatchObject({ trades: 3, wins: 2, losses: 0, breakevens: 1, totalR: 3.53, winRate: 100 });
    expect(p.short).toMatchObject({ trades: 1, losses: 1, totalR: -1, winRate: 0 });
    expect(p.averageWinR).toBe(1.75); // (2 + 1.5) ÷ 2
    expect(p.averageLossR).toBe(-1);
  });

  it("execution: rules, plan, ratings and mistakes", () => {
    const e = report.execution;
    expect(e.ruleCompliance).toEqual({ rate: 75, followed: 3, recorded: 4 });
    expect(e.plan).toEqual({ yes: 2, partial: 1, no: 1, unrecorded: 0, rate: 50, partialRate: 25 });
    expect(e.executionRating).toEqual({ average: 3.5, rated: 4 }); // (4 + 2 + 3 + 5) ÷ 4
    expect(e.disciplineRating).toEqual({ average: 3.67, rated: 3 }); // (5 + 2 + 4) ÷ 3
    expect(e.mistakes).toEqual([
      { key: "FOMO", count: 2 },
      { key: "Moved stop", count: 1 },
    ]);
    expect(e.tradesWithMistakes).toBe(2);
    expect(e.recurring).toEqual([
      { key: "FOMO", count: 2, reasons: ["repeated"], weeks: [] },
      { key: "Moved stop", count: 1, reasons: ["consecutive_weeks"], weeks: ["2026-11-02", "2026-11-09"] },
    ]);
  });

  it("forex sessions, all five in fixed order", () => {
    expect(report.sessions?.forexOnly).toBe(false);
    expect(report.sessions?.rows.map((r) => [r.key, r.trades, r.totalR])).toEqual([
      ["asia", 1, 1.5],
      ["london", 1, 2],
      ["overlap", 1, 0.03],
      ["new_york", 1, -1],
      ["off", 0, null],
    ]);
    expect(report.sessions?.rows[2].label).toBe("London/New York overlap");
  });

  it("daily R rows for the chart", () => {
    expect(report.days.map((d) => [d.date, d.r])).toEqual([
      ["2026-11-09", 2],
      ["2026-11-10", -1],
      ["2026-11-11", 0.03],
      ["2026-11-12", 1.5],
    ]);
  });

  it("profit factor is null (shown —) when there are no losses", () => {
    const wins = [trade({ tradeDate: "2026-11-09", net: 100, r: 1 }), trade({ tradeDate: "2026-11-10", net: 50, r: 0.5 })];
    const r = reviewReport(wins, "weekly", "forex", "2026-11-09", { ...BE, today: "2026-11-20" });
    expect(r.overall.profitFactor).toEqual([{ currency: "USD", value: null }]);
    expect(r.overall.closedTradeDrawdown).toEqual([{ currency: "USD", amount: 0 }]);
    expect(r.overall.winRate).toBe(100);
  });

  it("uses the configured breakeven thresholds", () => {
    const list = [trade({ tradeDate: "2026-11-09", net: 20, r: 0.2 }), trade({ tradeDate: "2026-11-10", net: 4 })];
    const strict = reviewReport(list, "weekly", "forex", "2026-11-09", { breakevenR: 0.05, breakevenAmount: 0, today: "2026-11-20" });
    expect([strict.overall.wins, strict.overall.breakevens]).toEqual([2, 0]);
    const loose = reviewReport(list, "weekly", "forex", "2026-11-09", { breakevenR: 0.25, breakevenAmount: 5, today: "2026-11-20" });
    expect([loose.overall.wins, loose.overall.breakevens]).toEqual([0, 2]);
    expect(loose.breakeven).toEqual({ r: 0.25, amount: 5 });
  });

  it("a provisional (Saturday) review covers the week to date and never anything after today or now", () => {
    const list = [
      trade({ tradeDate: "2026-11-13", net: 100, r: 1 }),
      trade({ tradeDate: "2026-11-14", net: 40, r: 0.4, closedAt: new Date("2026-11-14T18:00:00Z") }), // closes after `now`
      trade({ tradeDate: "2026-11-15", net: 60, r: 0.6 }), // Sunday: after today
    ];
    const r = reviewReport(list, "weekly", "forex", "2026-11-09", { ...BE, today: "2026-11-14", now: new Date("2026-11-14T15:00:00Z") });
    expect(r.status).toBe("provisional");
    expect(r.asOf).toBe("2026-11-14");
    expect(r.overall.trades).toBe(1);
    expect(r.overall.totalR).toBe(1);
  });

  it("a future period has no figures", () => {
    const r = reviewReport([trade({ tradeDate: "2026-11-23", net: 100, r: 1 })], "weekly", "forex", "2026-11-23", { ...BE, today: "2026-11-20" });
    expect(r.status).toBe("future");
    expect(r.overall.trades).toBe(0);
    expect(r.performance.bestTrade).toBeNull();
  });

  it("falls back to net P&L in the main currency when a trade has no R", () => {
    const list = [
      trade({ id: "x1", tradeDate: "2026-11-09", net: 300, r: null, setups: ["A"] }),
      trade({ id: "x2", tradeDate: "2026-11-10", net: -80, r: -0.8, setups: ["B"] }),
      trade({ id: "x3", tradeDate: "2026-11-10", net: 900, r: 3, currency: "EUR", setups: ["C"] }),
    ];
    const r = reviewReport(list, "weekly", "forex", "2026-11-09", { ...BE, today: "2026-11-20" });
    expect(r.basis).toEqual({ by: "net", currency: "USD" }); // USD has 2 trades, EUR 1
    expect(r.performance.bestTrade?.id).toBe("x1");
    expect(r.performance.worstTrade?.id).toBe("x2");
    expect(r.performance.bestSetup).toMatchObject({ key: "A", score: 300 });
    expect(r.performance.worstSetup).toMatchObject({ key: "B", score: -80 });
    expect(r.overall.pnl.map((p) => [p.currency, p.net])).toEqual([
      ["EUR", 900],
      ["USD", 220],
    ]);
    expect(r.overall.totalR).toBe(2.2); // R is currency-free: −0.8 + 3 over the 2 trades with R
    expect(r.overall.rTrades).toBe(2);
  });
});

describe("combined scope", () => {
  const list = [
    trade({ tradeDate: "2026-11-09", net: 100, r: 1, currency: "USD", session: "london" }),
    trade({ tradeDate: "2026-11-10", net: 50, r: 0.5, currency: "EUR", session: "asia" }),
    trade({ tradeDate: "2026-11-11", net: -20, r: -0.2, currency: "USDT", assetClass: "crypto", instrument: "BTCUSDT", session: null }),
  ];
  const rates = [
    { from: "EUR", to: "USD", rate: 1.1, asOf: "2026-11-01" },
    { from: "USDT", to: "USD", rate: 1, asOf: "2026-11-01" },
  ];

  it("converts only with manual rates, method shown", () => {
    const r = reviewReport(list, "weekly", "combined", "2026-11-09", { ...BE, today: "2026-11-20", reportingCurrency: "USD", fxRates: rates });
    // 100 + 50 × 1.1 + (−20) × 1 = 135
    expect(r.overall.converted?.total).toBe(135);
    expect(r.overall.converted?.method).toMatch(/manual rate/);
    expect(r.overall.conversionMissing).toEqual([]);
  });

  it("lists currencies separately when a rate is missing", () => {
    const r = reviewReport(list, "weekly", "combined", "2026-11-09", { ...BE, today: "2026-11-20", reportingCurrency: "USD", fxRates: rates.slice(0, 1) });
    expect(r.overall.converted).toBeNull();
    expect(r.overall.conversionMissing).toEqual(["USDT"]);
    expect(r.overall.pnl.map((p) => p.currency)).toEqual(["EUR", "USD", "USDT"]);
  });

  it("sessions use Forex trades only; Crypto gets none", () => {
    const combined = reviewReport(list, "weekly", "combined", "2026-11-09", { ...BE, today: "2026-11-20" });
    expect(combined.sessions?.forexOnly).toBe(true);
    expect(combined.sessions?.trades).toBe(2);
    expect(combined.overall.trades).toBe(3);
    const cryptoOnly = reviewReport(list, "weekly", "crypto", "2026-11-09", { ...BE, today: "2026-11-20" });
    expect(cryptoOnly.sessions).toBeNull();
    expect(cryptoOnly.overall.trades).toBe(1);
    const forexOnly = reviewReport(list, "weekly", "forex", "2026-11-09", { ...BE, today: "2026-11-20" });
    expect(forexOnly.overall.trades).toBe(2);
  });
});

describe("monthly review report (hand-calculated)", () => {
  // April 2026 starts on a Wednesday: weeks 1–5 Apr (clipped), 6–12, 13–19, 20–26, 27–30 Apr (clipped).
  const list = [
    trade({ tradeDate: "2026-03-31", net: 999, r: 9.99 }), // same Mon–Sun week, previous month
    trade({ id: "b", tradeDate: "2026-04-01", net: 100, r: 1, mistakes: ["Late entry"], setups: ["Breakout"] }),
    trade({ id: "c", tradeDate: "2026-04-03", net: -50, r: -0.5, setups: ["Breakout"] }),
    trade({ id: "d", tradeDate: "2026-04-08", net: -200, r: -2, mistakes: ["Late entry"], setups: ["Reversal"] }),
    trade({ id: "e", tradeDate: "2026-04-21", net: 300, r: 3, setups: ["Breakout"] }),
    trade({ id: "f", tradeDate: "2026-04-30", net: 20, r: 0.2, setups: ["Reversal"] }),
    trade({ tradeDate: "2026-05-01", net: 777, r: 7.77 }),
  ];
  const report = reviewReport(list, "monthly", "forex", "2026-04-01", { ...BE, today: "2026-05-10" });
  const m = report.monthly!;

  it("week-by-week rows, clipped to the month and labelled", () => {
    expect(m.weeks.map((w) => [w.label, w.weekStart, w.from, w.to, w.clipped, w.trades, w.r])).toEqual([
      ["Week 1 · 1–5 Apr", "2026-03-30", "2026-04-01", "2026-04-05", true, 2, 0.5],
      ["Week 2 · 6–12 Apr", "2026-04-06", "2026-04-06", "2026-04-12", false, 1, -2],
      ["Week 3 · 13–19 Apr", "2026-04-13", "2026-04-13", "2026-04-19", false, 0, null],
      ["Week 4 · 20–26 Apr", "2026-04-20", "2026-04-20", "2026-04-26", false, 1, 3],
      ["Week 5 · 27–30 Apr", "2026-04-27", "2026-04-27", "2026-04-30", true, 1, 0.2],
    ]);
    expect(m.weeks[0].net).toEqual([{ currency: "USD", amount: 50 }]);
  });

  it("month totals, best/worst week and trend", () => {
    expect(report.overall.trades).toBe(5);
    expect(report.overall.pnl[0].net).toBe(170); // 100 − 50 − 200 + 300 + 20
    expect(report.overall.totalR).toBe(1.7);
    // Cumulative 100 → 50 → −150 → 150 → 170: peak 100, trough −150.
    expect(report.overall.closedTradeDrawdown).toEqual([{ currency: "USD", amount: 250 }]);
    expect(m.bestWeek?.index).toBe(4);
    expect(m.worstWeek?.index).toBe(2);
    expect(m.trend).toEqual([
      { label: "Week 1 · 1–5 Apr", r: 0.5, cumulativeR: 0.5 },
      { label: "Week 2 · 6–12 Apr", r: -2, cumulativeR: -1.5 },
      { label: "Week 3 · 13–19 Apr", r: null, cumulativeR: -1.5 },
      { label: "Week 4 · 20–26 Apr", r: 3, cumulativeR: 1.5 },
      { label: "Week 5 · 27–30 Apr", r: 0.2, cumulativeR: 1.7 },
    ]);
  });

  it("strategy ranking applies the monthly minimum sample", () => {
    // Breakout 1 − 0.5 + 3 = 3.5R (3 trades); Reversal −2 + 0.2 = −1.8R (2 trades).
    expect(report.performance.setupMinSample).toBe(2);
    expect(report.performance.bestSetup).toMatchObject({ key: "Breakout", trades: 3, score: 3.5 });
    expect(report.performance.worstSetup).toMatchObject({ key: "Reversal", trades: 2, score: -1.8 });
    const strict = reviewReport(list, "monthly", "forex", "2026-04-01", { ...BE, today: "2026-05-10", setupMinSample: 3 });
    expect(strict.performance.bestSetup?.key).toBe("Breakout");
    expect(strict.performance.worstSetup).toBeNull();
  });

  it("mistake frequency per week and recurring mistakes across consecutive weeks", () => {
    expect(m.mistakeFrequency).toEqual([{ key: "Late entry", total: 2, perWeek: [1, 1, 0, 0, 0] }]);
    expect(report.execution.recurring).toEqual([{ key: "Late entry", count: 2, reasons: ["repeated", "consecutive_weeks"], weeks: ["2026-03-30", "2026-04-06"] }]);
  });

  it("an unfinished month is provisional: later weeks are future and left out of the trend", () => {
    const r = reviewReport(list, "monthly", "forex", "2026-04-01", { ...BE, today: "2026-04-15" });
    expect(r.status).toBe("provisional");
    expect(r.overall.trades).toBe(3); // b, c, d
    expect(r.monthly?.weeks.map((w) => w.status)).toEqual(["ended", "ended", "provisional", "future", "future"]);
    expect(r.monthly?.trend).toHaveLength(3);
  });

  it("leap-year February: five weeks, the leap day in the last", () => {
    const r = reviewReport([trade({ tradeDate: "2024-02-29", net: 10, r: 0.1 })], "monthly", "forex", "2024-02-01", { ...BE, today: "2024-03-10" });
    expect(r.period).toEqual({ start: "2024-02-01", end: "2024-02-29", label: "February 2024" });
    expect(r.monthly?.weeks.map((w) => w.label)).toEqual(["Week 1 · 1–4 Feb", "Week 2 · 5–11 Feb", "Week 3 · 12–18 Feb", "Week 4 · 19–25 Feb", "Week 5 · 26–29 Feb"]);
    expect(r.monthly?.weeks[4].trades).toBe(1);
  });
});

describe("daylight-saving changes (March 2026)", () => {
  it("trade dates follow the journal time zone across the clock change", () => {
    // 23:30 UTC on Sunday 29 March is 00:30 BST on Monday 30 March in London.
    expect(todayKey(new Date("2026-03-29T23:30:00Z"), "UTC")).toBe("2026-03-29");
    expect(todayKey(new Date("2026-03-29T23:30:00Z"), "Europe/London")).toBe("2026-03-30");
    // The week before the change is Mon 23 – Sun 29 March either way.
    expect(reviewPeriod("weekly", "2026-03-29").start).toBe("2026-03-23");
  });

  it("sessions follow each centre's own daylight-saving rules; weeks stay Mon–Sun", () => {
    const at = (iso: string) => ({ openedAt: new Date(iso), closedAt: new Date(iso), session: null });
    const list = [
      trade({ tradeDate: "2026-03-04", net: 10, r: 0.1, ...at("2026-03-04T12:30:00Z") }), // London 12:30 GMT, NY 07:30 EST → London
      trade({ tradeDate: "2026-03-11", net: 10, r: 0.1, ...at("2026-03-11T12:30:00Z") }), // NY on EDT (8 Mar): 08:30 → overlap
      trade({ tradeDate: "2026-03-27", net: 10, r: 0.1, ...at("2026-03-27T07:30:00Z") }), // London 07:30 GMT, Tokyo 16:30 → Asia
      trade({ tradeDate: "2026-03-30", net: 10, r: 0.1, ...at("2026-03-30T07:30:00Z") }), // London on BST (29 Mar): 08:30 → London
      trade({ tradeDate: "2026-03-30", net: 10, r: 0.1, ...at("2026-03-30T12:30:00Z") }), // London 13:30, NY 08:30 → overlap
    ];
    const r = reviewReport(list, "monthly", "forex", "2026-03-01", { ...BE, today: "2026-04-10" });
    expect(Object.fromEntries(r.sessions!.rows.map((s) => [s.key, s.trades]))).toEqual({ asia: 1, london: 2, overlap: 2, new_york: 0, off: 0 });
    // 1 March 2026 is a Sunday: six week rows, the first a single day.
    expect(r.monthly?.weeks.map((w) => [w.from, w.to])).toEqual([
      ["2026-03-01", "2026-03-01"],
      ["2026-03-02", "2026-03-08"],
      ["2026-03-09", "2026-03-15"],
      ["2026-03-16", "2026-03-22"],
      ["2026-03-23", "2026-03-29"],
      ["2026-03-30", "2026-03-31"],
    ]);
    expect(r.monthly?.weeks.map((w) => w.trades)).toEqual([0, 1, 1, 0, 1, 2]);
  });
});
