import { describe, expect, it } from "vitest";
import { computeGoals, goalInputs, msUntilReset } from "@/lib/journal/calc/goals";
import { rulesSchema } from "@/lib/journal/calc/rules";

// Breakout 5K one-step: +10% target, 6% static drawdown, 3% daily loss of the prior day's balance, reset 00:00 UTC.
const breakout = rulesSchema.parse({
  profitTarget: { kind: "percent", value: 10 },
  maxDrawdown: { kind: "percent", value: 6, mode: "static" },
  dailyLoss: { kind: "percent", value: 3, basis: "day_start_balance" },
});
const base = { rules: breakout, startingBalance: 5000, currency: "USD", timeZone: "UTC", resetTime: "00:00" };

describe("prop-firm goals", () => {
  it("matches the firm dashboard on a fresh account", () => {
    const g = computeGoals(goalInputs({ ...base, trades: [], readings: [] }), new Date("2026-11-29T12:40:28Z"));
    expect(g.equity).toBe(5000);
    expect(g.profitTarget).toMatchObject({ limit: 5500, progressPct: 0, reached: false });
    expect(g.maxDrawdown).toMatchObject({ limit: 4700, mode: "static", breached: false });
    expect(g.dailyLoss).toMatchObject({ limit: 4850, priorDayBalance: 5000 });
    // 11h 19m 32s to midnight UTC.
    expect(g.resetInMs).toBe((11 * 3600 + 19 * 60 + 32) * 1000);
  });

  it("uses the prior day's closing balance for today's daily floor", () => {
    const inputs = goalInputs({
      ...base,
      trades: [
        { net: 200, closedAt: "2026-11-28T10:00:00Z" },
        { net: -50, closedAt: "2026-11-29T09:00:00Z" },
      ],
      readings: [],
    });
    const g = computeGoals(inputs, new Date("2026-11-29T15:00:00Z"));
    expect(g.equity).toBe(5150);
    expect(g.dailyLoss).toMatchObject({ priorDayBalance: 5200, limit: 5044 }); // 5200 − 3% of 5200
    expect(g.profitTarget?.progressPct).toBe(30);
    // Next day, today's loss is part of the prior-day balance.
    const next = computeGoals(inputs, new Date("2026-11-30T01:00:00Z"));
    expect(next.dailyLoss?.priorDayBalance).toBe(5150);
  });

  it("prefers a newer reading, and trails the drawdown floor from the peak", () => {
    const trailing = rulesSchema.parse({ maxDrawdown: { kind: "amount", value: 300, mode: "trailing" } });
    const inputs = goalInputs({
      ...base,
      rules: trailing,
      trades: [{ net: 400, closedAt: "2026-11-28T10:00:00Z" }],
      readings: [{ equity: 5320, balance: 5400, takenAt: "2026-11-29T08:00:00Z" }],
    });
    const g = computeGoals(inputs, new Date("2026-11-29T09:00:00Z"));
    expect(g.equitySource).toBe("reading");
    expect(g.equity).toBe(5320);
    expect(g.maxDrawdown).toMatchObject({ limit: 5100, breached: false });
  });

  it("ignores open trades and readings older than the last close", () => {
    const inputs = goalInputs({
      ...base,
      trades: [
        { net: -100, closedAt: "2026-11-29T10:00:00Z", status: "closed" },
        { net: 999, closedAt: null, status: "open" },
      ],
      readings: [{ equity: 6000, balance: 6000, takenAt: "2026-11-28T10:00:00Z" }],
    });
    expect(inputs.reading).toBeNull();
    expect(computeGoals(inputs, new Date("2026-11-29T11:00:00Z")).equity).toBe(4900);
  });

  it("counts down to a reset in another time zone", () => {
    // 17:00 New York (EST, UTC−5) is 22:00 UTC; at 21:30 UTC there are 30 minutes left.
    expect(msUntilReset(new Date("2026-11-29T21:30:00Z"), "America/New_York", "17:00")).toBe(30 * 60_000);
  });
});
