/**
 * Prop-firm rule engine. A phase stores its own copy of the rules (a snapshot),
 * so editing a template never changes history.
 *
 * What it can and cannot know: with closed trades only, every figure is a
 * closed-trade estimate (realized balance). Floating losses inside a day are
 * invisible to it, so an "ok" daily-loss or drawdown check is never proof of
 * compliance. Balance/equity snapshots you enter are checked as well and
 * labelled as manual. Nothing here is presented as verified compliance.
 */

import { z } from "zod";
import { round } from "./common";
import { isEligible, sortByClose, type TradeFact } from "./metrics";
import { tradingDay, zonedParts } from "./time";

const limit = z.object({ kind: z.enum(["percent", "amount"]), value: z.number().positive() });

export const rulesSchema = z.object({
  profitTarget: limit.nullish(),
  /** percent: of the phase's starting balance, or of each day's starting balance. */
  dailyLoss: limit.extend({ basis: z.enum(["starting_balance", "day_start_balance"]).default("starting_balance") }).nullish(),
  /** static: floor = start − limit. trailing: floor follows the highest closed balance. eod_trailing: the highest end-of-day balance. */
  maxDrawdown: limit.extend({ mode: z.enum(["static", "trailing", "eod_trailing"]).default("static") }).nullish(),
  minTradingDays: z.number().int().min(0).nullish(),
  maxTradingDays: z.number().int().min(0).nullish(),
  /** No single day may make more than this share of the total profit. */
  consistency: z.object({ maxDayShareOfProfitPct: z.number().positive().max(100) }).nullish(),
  maxLeverage: z.number().positive().nullish(),
  maxPositionSize: z.number().positive().nullish(),
  allowedInstruments: z.array(z.string().trim().min(1)).default([]),
  newsTrading: z.enum(["allowed", "restricted"]).nullish(),
  weekendHolding: z.enum(["allowed", "restricted"]).nullish(),
  custom: z.array(z.object({ label: z.string().trim().min(1).max(120), description: z.string().trim().max(1000).default("") })).default([]),
});

export type PhaseRules = z.infer<typeof rulesSchema>;

/** Stored rules → typed rules; anything unreadable is dropped rather than guessed. */
export function parseRules(raw: unknown): PhaseRules {
  const parsed = rulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : rulesSchema.parse({});
}

export type CheckStatus = "ok" | "warning" | "breached" | "met" | "in_progress" | "unknown";
export type CheckBasis = "closed_trades" | "manual_snapshot" | "not_measured";

export type RuleCheck = {
  key: string;
  label: string;
  status: CheckStatus;
  basis: CheckBasis;
  value: number | null;
  limit: number | null;
  remaining: number | null;
  progressPct: number | null;
  detail: string;
};

export type Snapshot = { takenAt: Date; balance: number | null; equity: number | null };

export type PhaseEvaluation = {
  checks: RuleCheck[];
  closedPnl: number;
  closedBalance: number;
  tradingDays: number;
  overall: "breached" | "target_reached" | "in_progress";
  note: string;
};

export type EvaluateInput = {
  rules: PhaseRules;
  startingBalance: number;
  /** Trades of this phase only. Each may carry quantity/leverage for the position checks. */
  trades: (TradeFact & { quantity?: number | null; leverage?: number | null })[];
  snapshots?: Snapshot[];
  timeZone?: string;
  resetTime?: string;
  /** Warn once this share (%) of a loss allowance is used. */
  warningPct?: number;
};

export const ESTIMATE_NOTE =
  "Estimated from closed trades and the balance/equity readings entered here. Intraday floating losses are not seen, so this is not verified prop-firm compliance.";

const money = (v: number) => round(v, 2);

export function evaluatePhase(input: EvaluateInput): PhaseEvaluation {
  const { rules, startingBalance } = input;
  const tz = input.timeZone ?? "UTC";
  const reset = input.resetTime ?? "00:00";
  const warnAt = (input.warningPct ?? 80) / 100;
  const amountOf = (l: { kind: "percent" | "amount"; value: number }, base = startingBalance) => (l.kind === "percent" ? (base * l.value) / 100 : l.value);

  const trades = sortByClose(input.trades.filter(isEligible));
  const checks: RuleCheck[] = [];

  // Closed balance after each trade, end-of-day balances and per-day P&L.
  let balance = startingBalance;
  let peak = startingBalance;
  const dayNet = new Map<string, number>();
  const dayStart = new Map<string, number>();
  const dayEnd = new Map<string, number>();
  /** Lowest closed balance reached inside each trading day (after any of its trades). */
  const dayLow = new Map<string, number>();
  // One point per trade, in the same order as `trades` (read by index, never by time:
  // two trades can close in the same second).
  const timeline: { day: string; balance: number; peak: number }[] = [];
  for (const t of trades) {
    const day = tradingDay(t.closedAt ?? t.openedAt, tz, reset);
    if (!dayStart.has(day)) dayStart.set(day, balance);
    balance += t.net;
    peak = Math.max(peak, balance);
    dayNet.set(day, (dayNet.get(day) ?? 0) + t.net);
    dayEnd.set(day, balance);
    dayLow.set(day, Math.min(dayLow.get(day) ?? Infinity, balance));
    timeline.push({ day, balance, peak });
  }
  const closedPnl = balance - startingBalance;

  // Profit target
  if (rules.profitTarget) {
    const target = amountOf(rules.profitTarget);
    const met = closedPnl >= target;
    checks.push({
      key: "profitTarget",
      label: "Profit target",
      status: met ? "met" : "in_progress",
      basis: "closed_trades",
      value: money(closedPnl),
      limit: money(target),
      remaining: money(Math.max(0, target - closedPnl)),
      progressPct: target > 0 ? round(Math.max(0, (closedPnl / target) * 100), 1) : null,
      detail: met ? "Reached on closed trades." : `${money(Math.max(0, target - closedPnl))} to go on closed trades.`,
    });
  }

  // Daily loss: the deepest point a day's closed balance reached below that day's
  // starting balance, not just where the day finished (−6000 then +3000 is a 6000 loss).
  if (rules.dailyLoss) {
    let worst = 0;
    let worstUse = 0;
    let breachedDay: string | null = null;
    for (const [day, start] of dayStart) {
      const allowance = amountOf(rules.dailyLoss, rules.dailyLoss.basis === "day_start_balance" ? start : startingBalance);
      const dip = Math.min(0, (dayLow.get(day) ?? start) - start);
      if (dip < worst) worst = dip;
      const use = allowance > 0 ? -dip / allowance : 0;
      if (use > worstUse) worstUse = use;
      if (dip < 0 && -dip >= allowance && !breachedDay) breachedDay = day;
    }
    const allowance = amountOf(rules.dailyLoss);
    checks.push({
      key: "dailyLoss",
      label: "Daily loss limit",
      status: breachedDay ? "breached" : worstUse >= warnAt ? "warning" : "ok",
      basis: "closed_trades",
      value: money(worst),
      limit: money(allowance),
      remaining: null,
      progressPct: round(Math.max(0, worstUse * 100), 1),
      detail: breachedDay
        ? `Closed trades lost the full allowance on ${breachedDay}.`
        : `Deepest closed-trade loss within a day: ${money(worst)} (${round(worstUse * 100, 1)}% of the allowance).`,
    });
  }

  // Maximum drawdown
  if (rules.maxDrawdown) {
    const allowed = amountOf(rules.maxDrawdown);
    const mode = rules.maxDrawdown.mode;
    const eodPeaks = [...dayEnd.values()];
    const floorNow =
      mode === "static" ? startingBalance - allowed : mode === "trailing" ? peak - allowed : Math.max(startingBalance, ...eodPeaks) - allowed;
    // Lowest closed balance against the floor that applied at the time.
    let breached = false;
    let eodPeak = startingBalance;
    let lastDay: string | null = null;
    for (const point of timeline) {
      const day = point.day;
      if (lastDay !== null && day !== lastDay) eodPeak = Math.max(eodPeak, dayEnd.get(lastDay) ?? eodPeak);
      lastDay = day;
      const floor = mode === "static" ? startingBalance - allowed : mode === "trailing" ? point.peak - allowed : eodPeak - allowed;
      if (point.balance <= floor) breached = true;
    }
    const remaining = balance - floorNow;
    checks.push({
      key: "maxDrawdown",
      label: `Maximum drawdown (${mode === "static" ? "static" : mode === "trailing" ? "trailing" : "end-of-day trailing"})`,
      status: breached ? "breached" : allowed > 0 && 1 - remaining / allowed >= warnAt ? "warning" : "ok",
      basis: "closed_trades",
      value: money(balance),
      limit: money(floorNow),
      remaining: money(remaining),
      progressPct: allowed > 0 ? round(Math.max(0, (1 - remaining / allowed) * 100), 1) : null,
      detail: breached ? "A closed balance reached the drawdown floor." : `Closed balance is ${money(remaining)} above the floor of ${money(floorNow)}.`,
    });

    // Manual balance/equity readings against the same floor.
    const readings = (input.snapshots ?? []).filter((s) => s.equity !== null || s.balance !== null);
    if (readings.length) {
      const lowest = readings.reduce((min, s) => Math.min(min, (s.equity ?? s.balance) as number), Infinity);
      checks.push({
        key: "maxDrawdownSnapshots",
        label: "Drawdown on recorded balance/equity",
        status: lowest <= floorNow ? "breached" : allowed > 0 && 1 - (lowest - floorNow) / allowed >= warnAt ? "warning" : "ok",
        basis: "manual_snapshot",
        value: money(lowest),
        limit: money(floorNow),
        remaining: money(lowest - floorNow),
        progressPct: null,
        detail: `Lowest of ${readings.length} reading${readings.length === 1 ? "" : "s"} you entered.`,
      });
    }
  }

  // Trading days: distinct days with a trade opened.
  const days = new Set(input.trades.filter((t) => t.status !== "cancelled").map((t) => tradingDay(t.openedAt, tz, reset)));
  if (rules.minTradingDays) {
    const met = days.size >= rules.minTradingDays;
    checks.push({
      key: "minTradingDays",
      label: "Minimum trading days",
      status: met ? "met" : "in_progress",
      basis: "closed_trades",
      value: days.size,
      limit: rules.minTradingDays,
      remaining: Math.max(0, rules.minTradingDays - days.size),
      progressPct: round(Math.min(100, (days.size / rules.minTradingDays) * 100), 1),
      detail: `${days.size} of ${rules.minTradingDays} days.`,
    });
  }
  if (rules.maxTradingDays) {
    const over = days.size > rules.maxTradingDays;
    checks.push({
      key: "maxTradingDays",
      label: "Maximum trading days",
      status: over ? "breached" : days.size / rules.maxTradingDays >= warnAt ? "warning" : "ok",
      basis: "closed_trades",
      value: days.size,
      limit: rules.maxTradingDays,
      remaining: Math.max(0, rules.maxTradingDays - days.size),
      progressPct: round(Math.min(100, (days.size / rules.maxTradingDays) * 100), 1),
      detail: `${days.size} of ${rules.maxTradingDays} days used.`,
    });
  }

  // Consistency: best day's share of the total profit.
  if (rules.consistency) {
    const best = Math.max(0, ...dayNet.values());
    const share = closedPnl > 0 ? (best / closedPnl) * 100 : null;
    checks.push({
      key: "consistency",
      label: "Consistency",
      status: share === null ? "in_progress" : share > rules.consistency.maxDayShareOfProfitPct ? "warning" : "ok",
      basis: "closed_trades",
      value: share === null ? null : round(share, 1),
      limit: rules.consistency.maxDayShareOfProfitPct,
      remaining: null,
      progressPct: null,
      detail:
        share === null
          ? "Applies once the phase is in profit."
          : share > rules.consistency.maxDayShareOfProfitPct
            ? `The best day made ${round(share, 1)}% of the profit (limit ${rules.consistency.maxDayShareOfProfitPct}%).`
            : `The best day made ${round(share, 1)}% of the profit.`,
    });
  }

  // Position checks on what each trade recorded.
  if (rules.maxPositionSize) {
    const over = input.trades.filter((t) => typeof t.quantity === "number" && t.quantity > (rules.maxPositionSize as number));
    checks.push(positionCheck("maxPositionSize", "Maximum position size", over.length, `${over.length} trade(s) above ${rules.maxPositionSize}.`));
  }
  if (rules.maxLeverage) {
    const over = input.trades.filter((t) => typeof t.leverage === "number" && t.leverage > (rules.maxLeverage as number));
    checks.push(positionCheck("maxLeverage", "Maximum leverage", over.length, `${over.length} trade(s) above ${rules.maxLeverage}×. Only trades with a recorded leverage are checked.`));
  }
  if (rules.allowedInstruments.length) {
    const allowed = new Set(rules.allowedInstruments.map((s) => s.toUpperCase()));
    const outside = input.trades.filter((t) => !allowed.has(t.instrument.toUpperCase()));
    checks.push(positionCheck("allowedInstruments", "Allowed instruments", outside.length, `${outside.length} trade(s) on instruments outside the list.`));
  }
  if (rules.weekendHolding === "restricted") {
    const held = input.trades.filter((t) => heldOverWeekend(t, tz));
    checks.push(positionCheck("weekendHolding", "No weekend holding", held.length, `${held.length} trade(s) held over a weekend.`));
  }
  if (rules.newsTrading === "restricted") {
    checks.push({ key: "newsTrading", label: "News trading restricted", status: "unknown", basis: "not_measured", value: null, limit: null, remaining: null, progressPct: null, detail: "Not measured: check trades around news yourself." });
  }
  for (const [i, c] of rules.custom.entries()) {
    checks.push({ key: `custom-${i}`, label: c.label, status: "unknown", basis: "not_measured", value: null, limit: null, remaining: null, progressPct: null, detail: c.description || "Checked by you." });
  }

  const breached = checks.some((c) => c.status === "breached" && c.key !== "consistency");
  const targetMet = checks.find((c) => c.key === "profitTarget")?.status === "met";
  const daysMet = !rules.minTradingDays || days.size >= rules.minTradingDays;
  return {
    checks,
    closedPnl: money(closedPnl),
    closedBalance: money(balance),
    tradingDays: days.size,
    overall: breached ? "breached" : targetMet && daysMet ? "target_reached" : "in_progress",
    note: ESTIMATE_NOTE,
  };
}

function positionCheck(key: string, label: string, violations: number, detail: string): RuleCheck {
  return { key, label, status: violations ? "breached" : "ok", basis: "closed_trades", value: violations, limit: 0, remaining: null, progressPct: null, detail };
}

/** True when a position was open at any moment of a Saturday or Sunday in `tz`. */
export function heldOverWeekend(t: TradeFact, tz: string): boolean {
  const end = (t.closedAt ?? new Date()).getTime();
  for (let at = t.openedAt.getTime(); at <= end; at += 3_600_000) {
    if (zonedParts(new Date(at), tz).weekday >= 5) return true;
  }
  return zonedParts(new Date(end), tz).weekday >= 5;
}
