import { describe, expect, it } from "vitest";
import { buildCalendarGrid, buildCombinedCalendarGrid } from "@/lib/journal/server/calendar";

describe("calendar: open trades", () => {
  const open = new Map([["2026-12-02", 1]]);

  it("marks an open trade on its day without counting it in P&L or trades", () => {
    const grid = buildCalendarGrid(2026, 12, [], new Set(), {}, open);
    const day = grid.weeks.flatMap((w) => w.days).find((d) => d.date === "2026-12-02")!;
    expect(day.open).toBe(1);
    expect(day.trades).toBe(0);
    expect(day.net).toBe(0);
    expect(grid.monthTotal).toMatchObject({ open: 1, trades: 0, net: 0 });
    expect(grid.weeks.find((w) => w.days.some((d) => d.date === "2026-12-02"))!.total.open).toBe(1);
  });

  it("combined grid carries the open count too", () => {
    const grid = buildCombinedCalendarGrid(2026, 12, [{ tradeDate: "2026-12-02", net: 10, currency: "USD", r: 1 }], new Set(), {}, open);
    expect(grid.monthTotal).toMatchObject({ open: 1, trades: 1 });
  });

  it("open days outside the month don't count toward the month", () => {
    const grid = buildCalendarGrid(2026, 12, [], new Set(), {}, new Map([["2026-11-30", 2]]));
    expect(grid.monthTotal.open).toBe(0);
  });
});
