/**
 * Time zones, trading days and forex sessions (Intl only, DST-aware). Sessions
 * apply to every forex pair; crypto trades are never given one.
 */

import type { ForexSession } from "../constants";

export type ZonedParts = { dateKey: string; year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const WEEKDAY_LABELS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of `date` in `timeZone`. `weekday`: 0 = Monday … 6 = Sunday. */
export function zonedParts(date: Date, timeZone = "UTC"): ZonedParts {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(date).map((p) => [p.type, p.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    year,
    month,
    day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(String(parts.weekday)),
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function minutesOf(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return 0;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

/**
 * The trading day a moment belongs to, for a day that starts at `resetTime`
 * (HH:MM) in `timeZone` — e.g. a prop firm's daily-loss reset. The day is named
 * by the local date on which it started.
 *
 * Compared on the local wall clock, not by subtracting elapsed time, so the
 * reset stays at the same local time across daylight-saving changes: before the
 * reset belongs to the previous local date, at or after it to the current one.
 */
export function tradingDay(date: Date, timeZone = "UTC", resetTime = "00:00"): string {
  const reset = minutesOf(resetTime);
  const p = zonedParts(date, timeZone);
  return p.hour * 60 + p.minute < reset ? addDays(p.dateKey, -1) : p.dateKey;
}

/** Calendar arithmetic on YYYY-MM-DD keys (UTC-based, so no DST surprises). */
export function addDays(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(dateKey: string): number {
  return (new Date(`${dateKey}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Monday of the week containing `dateKey`. */
export function weekStart(dateKey: string): string {
  return addDays(dateKey, -weekdayOf(dateKey));
}

export function monthStart(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`;
}

export function monthEnd(dateKey: string): string {
  const d = new Date(`${monthStart(dateKey)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

export type SessionWindow = { timeZone: string; start: string; end: string };

/** Defaults: each centre's local business hours, so they follow its own daylight-saving changes. */
export const DEFAULT_SESSIONS: Record<"asia" | "london" | "new_york", SessionWindow> = {
  asia: { timeZone: "Asia/Tokyo", start: "09:00", end: "18:00" },
  london: { timeZone: "Europe/London", start: "08:00", end: "17:00" },
  new_york: { timeZone: "America/New_York", start: "08:00", end: "17:00" },
};

function inWindow(date: Date, w: SessionWindow): boolean {
  const p = zonedParts(date, w.timeZone);
  const t = p.hour * 60 + p.minute;
  const start = minutesOf(w.start);
  const end = minutesOf(w.end);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

/** The forex session a trade (any pair) was entered in. London and New York together count as the overlap. */
export function forexSession(openedAt: Date, sessions: Record<"asia" | "london" | "new_york", SessionWindow> = DEFAULT_SESSIONS): ForexSession {
  const london = inWindow(openedAt, sessions.london);
  const newYork = inWindow(openedAt, sessions.new_york);
  if (london && newYork) return "overlap";
  if (london) return "london";
  if (newYork) return "new_york";
  if (inWindow(openedAt, sessions.asia)) return "asia";
  return "off";
}
