/**
 * Prop-firm goals as a firm's dashboard shows them: current equity against
 * the target equity, the drawdown floor and today's daily-loss floor, plus
 * when the trading day resets.
 *
 * Split in two so cached pages never go stale:
 *  - goalInputs() (server): reduces closed trades to per-trading-day P&L.
 *  - computeGoals() (browser or server): applies "today" — which day is
 *    current, the prior-day balance, the countdown — at the moment it runs.
 *
 * Like the rule checks, these are estimates from closed trades and the
 * readings entered by hand; intraday floating P&L is never seen.
 * Client-safe (no server imports).
 */

import type { PhaseRules } from "./rules";
import { tradingDay, zonedParts } from "./time";

export type GoalInputs = {
  currency: string;
  startingBalance: number;
  profitTarget: PhaseRules["profitTarget"];
  maxDrawdown: PhaseRules["maxDrawdown"];
  dailyLoss: PhaseRules["dailyLoss"];
  timeZone: string;
  resetTime: string;
  /** Closed P&L per trading day (account time zone and reset), oldest first. */
  days: { day: string; net: number }[];
  /** Highest closed balance reached, starting balance included (for trailing drawdown). */
  closedPeak: number;
  /** Latest balance/equity entered by hand, if newer than the last closed trade. */
  reading: { equity: number | null; balance: number | null; takenAt: string } | null;
  lastClosedAt: string | null;
};

export type GoalTrade = { net: number | null; closedAt: Date | string | null; status?: string };
export type GoalReading = { equity: number | null; balance: number | null; takenAt: Date | string };

export function hasGoals(rules: Pick<PhaseRules, "profitTarget" | "maxDrawdown" | "dailyLoss">): boolean {
  return Boolean(rules.profitTarget || rules.maxDrawdown || rules.dailyLoss);
}

const iso = (d: Date | string) => (typeof d === "string" ? new Date(d) : d).toISOString();

/** Server side: closed trades of the current phase → compact, cache-safe goal inputs. */
export function goalInputs(input: {
  rules: PhaseRules;
  startingBalance: number;
  currency: string;
  timeZone: string;
  resetTime: string;
  trades: GoalTrade[];
  readings: GoalReading[];
}): GoalInputs {
  const closed = input.trades
    .filter((t) => (t.status === undefined || t.status === "closed") && t.net !== null && Number.isFinite(t.net) && t.closedAt)
    .map((t) => ({ net: t.net as number, at: new Date(t.closedAt as Date | string) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const byDay = new Map<string, number>();
  let balance = input.startingBalance;
  let peak = input.startingBalance;
  for (const t of closed) {
    const day = tradingDay(t.at, input.timeZone, input.resetTime);
    byDay.set(day, (byDay.get(day) ?? 0) + t.net);
    balance += t.net;
    peak = Math.max(peak, balance);
  }
  const lastClosedAt = closed.length ? closed[closed.length - 1].at.toISOString() : null;

  const latest = [...input.readings]
    .filter((r) => r.equity !== null || r.balance !== null)
    .sort((a, b) => new Date(b.takenAt).getTime() - new Date(a.takenAt).getTime())[0];
  const reading =
    latest && (!lastClosedAt || new Date(latest.takenAt).getTime() >= new Date(lastClosedAt).getTime())
      ? { equity: latest.equity, balance: latest.balance, takenAt: iso(latest.takenAt) }
      : null;

  return {
    currency: input.currency,
    startingBalance: input.startingBalance,
    profitTarget: input.rules.profitTarget ?? null,
    maxDrawdown: input.rules.maxDrawdown ?? null,
    dailyLoss: input.rules.dailyLoss ?? null,
    timeZone: input.timeZone,
    resetTime: input.resetTime,
    days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, net]) => ({ day, net: round2(net) })),
    closedPeak: round2(peak),
    reading,
    lastClosedAt,
  };
}

export type Goal = { current: number; limit: number; progressPct: number; breached: boolean };

export type Goals = {
  /** Latest reading when it's newer than the last closed trade, else the closed balance. */
  equity: number;
  equitySource: "reading" | "closed_trades";
  profitTarget: (Goal & { reached: boolean }) | null;
  maxDrawdown: (Goal & { mode: "static" | "trailing" | "eod_trailing" }) | null;
  dailyLoss: (Goal & { priorDayBalance: number }) | null;
  /** Milliseconds until the next daily reset. */
  resetInMs: number;
};

/** Applies "now": today's trading day, the prior-day balance and the time to the next reset. */
export function computeGoals(g: GoalInputs, now: Date): Goals {
  const today = tradingDay(now, g.timeZone, g.resetTime);
  const start = g.startingBalance;
  let closedBalance = start;
  let dayStart = start;
  let eodPeak = start;
  let running = start;
  for (const d of g.days) {
    closedBalance += d.net;
    if (d.day < today) {
      running += d.net;
      dayStart = running;
      eodPeak = Math.max(eodPeak, running);
    }
  }
  const readingValue = g.reading ? (g.reading.equity ?? g.reading.balance) : null;
  const equity = round2(readingValue ?? closedBalance);
  const amount = (l: { kind: "percent" | "amount"; value: number }, base: number) => (l.kind === "percent" ? (base * l.value) / 100 : l.value);
  const pct = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

  let profitTarget: Goals["profitTarget"] = null;
  if (g.profitTarget) {
    const need = amount(g.profitTarget, start);
    const limit = round2(start + need);
    profitTarget = { current: equity, limit, reached: equity >= limit, breached: false, progressPct: need > 0 ? pct(((equity - start) / need) * 100) : 0 };
  }

  let maxDrawdown: Goals["maxDrawdown"] = null;
  if (g.maxDrawdown) {
    const allowed = amount(g.maxDrawdown, start);
    const mode = g.maxDrawdown.mode;
    const base = mode === "static" ? start : mode === "trailing" ? Math.max(g.closedPeak, equity) : eodPeak;
    const limit = round2(base - allowed);
    maxDrawdown = { current: equity, limit, mode, breached: equity <= limit, progressPct: allowed > 0 ? pct(((base - equity) / allowed) * 100) : 0 };
  }

  let dailyLoss: Goals["dailyLoss"] = null;
  if (g.dailyLoss) {
    const allowed = amount(g.dailyLoss, g.dailyLoss.basis === "day_start_balance" ? dayStart : start);
    const limit = round2(dayStart - allowed);
    dailyLoss = {
      current: equity,
      limit,
      priorDayBalance: round2(dayStart),
      breached: equity <= limit,
      progressPct: allowed > 0 ? pct(((dayStart - equity) / allowed) * 100) : 0,
    };
  }

  return { equity, equitySource: readingValue !== null ? "reading" : "closed_trades", profitTarget, maxDrawdown, dailyLoss, resetInMs: msUntilReset(now, g.timeZone, g.resetTime) };
}

/** Time from `now` to the next HH:MM in `timeZone`. */
export function msUntilReset(now: Date, timeZone: string, resetTime: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(resetTime.trim());
  const reset = m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : 0;
  const p = zonedParts(now, timeZone);
  const minuteNow = p.hour * 60 + p.minute;
  let minutes = (reset - minuteNow + 1440) % 1440;
  if (minutes === 0) minutes = 1440;
  const intoMinute = now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  return minutes * 60_000 - intoMinute;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
