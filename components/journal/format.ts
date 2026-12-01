/**
 * Formatting helpers for the public journal. Client- and server-safe.
 */

const moneyFormatters = new Map<string, Intl.NumberFormat>();
function moneyFormatter(currency: string): Intl.NumberFormat {
  let f = moneyFormatters.get(currency);
  if (!f) {
    try {
      f = new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol" });
    } catch {
      f = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    moneyFormatters.set(currency, f);
  }
  return f;
}

/** "+$120.40" / "−$80.00" (a real minus sign, not a hyphen) for a signed money value. */
export function formatMoney(value: number | null | undefined, currency: string, signed = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = moneyFormatter(currency).format(Math.abs(value));
  if (!signed) return value < 0 ? `−${abs}` : abs;
  if (value > 0) return `+${abs}`;
  if (value < 0) return `−${abs}`;
  return abs;
}

export function formatR(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value).toFixed(2);
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${fixed}R`;
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(decimals)}%`;
}

export function formatPips(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)}`;
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: decimals });
}

/** text-success / text-danger / text-ink for a signed figure, green/red kept subtle. */
export function pnlClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return "text-ink-2";
  return value > 0 ? "text-success" : "text-danger";
}

export function titleCase(value: string): string {
  return value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

const monthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });

/** "November 2026" from a "YYYY-MM" key. */
export function formatMonthKey(monthKey: string): string {
  const d = new Date(`${monthKey}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return monthKey;
  return monthFormatter.format(d);
}

const dayFormatter = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** "21 Nov 2026" from a "YYYY-MM-DD" key or ISO timestamp. */
export function formatDateKey(dateKey: string): string {
  const d = new Date(dateKey.length <= 10 ? `${dateKey}T00:00:00Z` : dateKey);
  if (Number.isNaN(d.getTime())) return dateKey;
  return dayFormatter.format(d);
}

const timeFormatter = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return timeFormatter.format(d);
}

export function formatHoldTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours < 24) return mins ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

export function monthKeyFromDate(dateKey: string): string {
  return dateKey.slice(0, 7);
}
