import { describe, expect, it } from "vitest";
import { buildCalendarGrid } from "@/lib/journal/server/calendar";
import { monthlyReport, weeklyReport, type ReportTrade } from "@/lib/journal/reports";

function trade(partial: Partial<ReportTrade> & { id: string; tradeDate: string; net: number }): ReportTrade {
  return {
    accountId: "acc1",
    phaseId: null,
    instrument: "EURUSD",
    direction: "long",
    status: "closed",
    openedAt: new Date(`${partial.tradeDate}T10:00:00Z`),
    closedAt: new Date(`${partial.tradeDate}T12:00:00Z`),
    currency: "USD",
    gross: partial.net,
    commission: 0,
    financing: 0,
    initialRisk: null,
    riskPct: null,
    r: null,
    plannedRr: null,
    ...partial,
  };
}

describe("calendar grid building (pure)", () => {
  it("buckets trades by trade date into Mon–Sun weeks and totals the month", () => {
    // November 2026: 1 Nov is a Sunday, so the grid starts Mon 26 Oct.
    const grid = buildCalendarGrid(
      2026,
      11,
      [
        { tradeDate: "2026-11-02", net: 100, r: 1 },
        { tradeDate: "2026-11-02", net: -40, r: -0.4 },
        { tradeDate: "2026-11-09", net: -50, r: -0.5 },
      ],
      new Set(["2026-11-02"]),
    );

    expect(grid.year).toBe(2026);
    expect(grid.monthTotal.trades).toBe(3);
    expect(grid.monthTotal.net).toBe(10);
    expect(grid.monthTotal.wins).toBe(1);
    expect(grid.monthTotal.losses).toBe(2);

    const day2 = grid.weeks.flatMap((w) => w.days).find((d) => d.date === "2026-11-02")!;
    expect(day2.trades).toBe(2);
    expect(day2.net).toBe(60);
    expect(day2.wins).toBe(1);
    expect(day2.losses).toBe(1);
    expect(day2.hasJournal).toBe(true);
    expect(day2.inMonth).toBe(true);

    // A day with no trades outside the month (e.g. a late-October grid cell) is excluded from month totals.
    const octDay = grid.weeks[0].days[0];
    expect(octDay.inMonth).toBe(false);
    expect(octDay.trades).toBe(0);
  });

  it("marks a trade within the breakeven R as neither a win nor a loss", () => {
    const grid = buildCalendarGrid(2026, 11, [{ tradeDate: "2026-11-02", net: 5, r: 0.02 }], new Set());
    const day = grid.weeks.flatMap((w) => w.days).find((d) => d.date === "2026-11-02")!;
    expect(day.wins).toBe(0);
    expect(day.losses).toBe(0);
    expect(day.breakevens).toBe(1);
  });
});

describe("review figures for a sample week/month", () => {
  const trades: ReportTrade[] = [
    trade({ id: "1", tradeDate: "2026-11-09", net: 200, r: 2, direction: "long" }), // Monday of the week
    trade({ id: "2", tradeDate: "2026-11-10", net: -100, r: -1, direction: "short" }),
    trade({ id: "3", tradeDate: "2026-11-16", net: 50, r: 0.5, direction: "long" }), // next week
    trade({ id: "4", tradeDate: "2026-11-20", net: -30, r: -0.3, direction: "long" }),
  ];

  it("weeklyReport covers only the Mon–Sun week containing the given date", () => {
    const report = weeklyReport(trades, "2026-11-10");
    expect(report.from).toBe("2026-11-09");
    expect(report.to).toBe("2026-11-15");
    expect(report.trades).toBe(2);
    expect(report.wins).toBe(1);
    expect(report.losses).toBe(1);
    expect(report.netR).toBe(1);
    expect(report.byCurrency[0]).toMatchObject({ currency: "USD" });
    expect(report.byCurrency[0].summary.net).toBe(100);
  });

  it("monthlyReport covers the whole month and breaks it into weeks", () => {
    const report = monthlyReport(trades, "2026-11-15");
    expect(report.from).toBe("2026-11-01");
    expect(report.to).toBe("2026-11-30");
    expect(report.trades).toBe(4);
    expect(report.weeks.length).toBeGreaterThan(0);
    const weekOf9th = report.weeks.find((w) => w.from === "2026-11-09");
    expect(weekOf9th?.trades).toBe(2);
    expect(weekOf9th?.net).toBe(100);
  });
});
