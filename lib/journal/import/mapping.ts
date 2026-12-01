/**
 * Turns mapped CSV rows into normalized, validated trade candidates. Pure:
 * no database access, no FX/account context — the caller (the import
 * Server Action) attaches the account/instrument and runs
 * calculateForex/calculateCrypto afterwards. Nothing here mutates anything.
 */

import { rowToRecord } from "./csv";
import { DIRECTION_ALIASES, type DateFormat, type TargetField } from "./presets";

export type ColumnMapping = Partial<Record<TargetField, string>>;

export type ParsedTradeRow = {
  row: number; // 1-based, matching the CSV data rows (header excluded)
  externalId: string | null;
  symbol: string | null;
  direction: "long" | "short" | null;
  quantity: number | null;
  openedAt: Date | null;
  closedAt: Date | null;
  entryPrice: number | null;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  commission: number | null;
  financing: number | null;
  otherCosts: number | null;
  profit: number | null;
};

export type RowIssue = { row: number; field?: string; message: string };

export type MappingResult = {
  parsed: ParsedTradeRow[];
  /** Rows that failed validation and were not included in `parsed`. */
  errors: RowIssue[];
  /** Rows skipped because their symbol is not one being imported (e.g. not a configured Forex pair). */
  skipped: { row: number; reason: string }[];
};

/** "11/20/2026 14:30:00" etc. → a UTC instant, given the file's own time zone. */
export function parseFileDateTime(raw: string, format: DateFormat, timeZone: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})[ T]?(\d{1,2})?:?(\d{2})?:?(\d{2})?/.exec(s);
  if (!m) return null;
  const [, a, b, c, hh = "0", mm = "0", ss = "0"] = m;
  let year: number;
  let month: number;
  let day: number;
  if (format === "iso" || format === "ymd") {
    year = Number(a);
    month = Number(b);
    day = Number(c);
  } else if (format === "dmy") {
    day = Number(a);
    month = Number(b);
    year = Number(c);
  } else {
    month = Number(a);
    day = Number(b);
    year = Number(c);
  }
  if (year < 100) year += 2000;
  if (!(year > 1970 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  return zonedTimeToUtc(year, month, day, Number(hh), Number(mm), Number(ss), timeZone);
}

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();
function zonedFormatter(timeZone: string) {
  let f = zonedFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    zonedFormatters.set(timeZone, f);
  }
  return f;
}

/** Wall-clock date/time in `timeZone` → the UTC instant it represents. */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): Date {
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (timeZone === "UTC") return utcGuess;
  const parts = Object.fromEntries(zonedFormatter(timeZone).formatToParts(utcGuess).map((p) => [p.type, p.value]));
  const asIfUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  const diff = utcGuess.getTime() - asIfUtc;
  return new Date(utcGuess.getTime() + diff);
}

function num(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[, ]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (cleaned === "" || cleaned === "-") return null;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

function direction(raw: string | undefined): "long" | "short" | null {
  if (!raw) return null;
  return DIRECTION_ALIASES[raw.trim().toLowerCase()] ?? null;
}

export function mapRows(
  headers: string[],
  rows: string[][],
  mapping: ColumnMapping,
  opts: {
    dateFormat: DateFormat;
    timeZone: string;
    onlySymbol?: string;
    /**
     * Maps a row's raw symbol to the symbol it is imported as, or a reason to skip it
     * (e.g. resolveForexSymbol against the configured, active Forex pairs).
     */
    resolveSymbol?: (raw: string | null) => { ok: true; symbol: string | null } | { ok: false; reason: string };
  },
): MappingResult {
  const parsed: ParsedTradeRow[] = [];
  const errors: RowIssue[] = [];
  const skipped: { row: number; reason: string }[] = [];

  rows.forEach((cells, idx) => {
    const rowNum = idx + 1;
    if (cells.every((c) => c.trim() === "")) return; // fully blank line
    const rec = rowToRecord(headers, cells);
    const get = (f: TargetField) => (mapping[f] ? rec[mapping[f] as string] : undefined);

    let symbol = get("symbol")?.trim() || null;
    if (opts.onlySymbol && symbol && symbol.toUpperCase() !== opts.onlySymbol.toUpperCase()) {
      skipped.push({ row: rowNum, reason: `Symbol "${symbol}" is not ${opts.onlySymbol}.` });
      return;
    }
    if (opts.resolveSymbol) {
      const resolved = opts.resolveSymbol(symbol);
      if (!resolved.ok) {
        skipped.push({ row: rowNum, reason: resolved.reason });
        return;
      }
      symbol = resolved.symbol;
    }

    const dir = direction(get("direction"));
    const quantity = num(get("quantity"));
    const openedAt = get("openTime") ? parseFileDateTime(get("openTime") as string, opts.dateFormat, opts.timeZone) : null;
    const closedAt = get("closeTime") ? parseFileDateTime(get("closeTime") as string, opts.dateFormat, opts.timeZone) : null;
    const entryPrice = num(get("entryPrice"));

    const rowErrors: RowIssue[] = [];
    if (!dir) rowErrors.push({ row: rowNum, field: "direction", message: `Could not read a direction from "${get("direction") ?? ""}".` });
    if (quantity === null || quantity <= 0) rowErrors.push({ row: rowNum, field: "quantity", message: "Missing or invalid lot/size." });
    if (!openedAt) rowErrors.push({ row: rowNum, field: "openTime", message: `Could not read the open time from "${get("openTime") ?? ""}".` });
    if (entryPrice === null || entryPrice <= 0) rowErrors.push({ row: rowNum, field: "entryPrice", message: "Missing or invalid entry price." });
    if (get("closeTime") && !closedAt) rowErrors.push({ row: rowNum, field: "closeTime", message: `Could not read the close time from "${get("closeTime")}".` });

    if (rowErrors.length) {
      errors.push(...rowErrors);
      return;
    }

    parsed.push({
      row: rowNum,
      externalId: get("externalId")?.trim() || null,
      symbol,
      direction: dir,
      quantity,
      openedAt,
      closedAt,
      entryPrice,
      exitPrice: num(get("exitPrice")),
      stopLoss: num(get("stopLoss")),
      takeProfit: num(get("takeProfit")),
      commission: num(get("commission")),
      financing: num(get("financing")),
      otherCosts: num(get("otherCosts")),
      profit: num(get("profit")),
    });
  });

  return { parsed, errors, skipped };
}
