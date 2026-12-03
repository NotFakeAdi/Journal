/**
 * Formatting helpers for the CMS. No directives: safe in Server and Client
 * Components (fixed locale, so server and browser output always match).
 */

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

const integer = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const compactFmt = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });

export function formatNumber(n: number): string {
  return integer.format(n);
}

const money2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Money with cents, fixed locale: 1,284.50. Use for P&L, risk and values (formatNumber rounds to whole units). */
export function formatMoney(n: number): string {
  return money2.format(n);
}

/** 1,284 below 10,000; 12.9K / 4.2M above. */
export function compactNumber(n: number): string {
  return Math.abs(n) < 10_000 ? integer.format(n) : compactFmt.format(n);
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** Change between two periods. `null` when there is no previous value to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

/** Short day label for chart axes, e.g. "19 Nov". Input is a `YYYY-MM-DD` string (UTC day). */
export function dayLabel(day: string, withYear = false): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

export function weekdayDayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const PATH_GROUP_LABELS: Record<string, string> = {
  home: "Homepage",
  article: "Articles",
  category: "Category pages",
  tag: "Tag pages",
  archive: "Archive",
  search: "Search",
  about: "About",
  other: "Other pages",
};
