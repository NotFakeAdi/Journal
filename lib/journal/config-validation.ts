/**
 * Field-by-field checks, with suggested fixes, for the CONFIGURATION forms
 * (Forex pairs, crypto instruments, strategies/setups, mistake tags) and the
 * IMPORT wizard's column-mapping step. Pure and safe in Server and Client
 * Components, same pattern as lib/journal/account-validation.ts: the form
 * shows every problem at once, live, while typing.
 */

import { checkNumber, type FieldIssue } from "./account-validation";
import type { DateFormat, TargetField } from "./import/presets";

export type { FieldIssue };

/* ------------------------------ shared helpers ----------------------------- */

/** Like checkNumber, but the value must be strictly greater than zero. */
function checkPositive(input: string, label: string, { required = true }: { required?: boolean } = {}): FieldIssue | null {
  const base = checkNumber(input, { required, label });
  if (base) return base;
  const raw = input.trim();
  if (!raw) return null;
  const n = Number(raw.replace(/[,\s$€£₹]/g, ""));
  if (!(n > 0)) return { message: `The ${label} must be greater than zero.` };
  return null;
}

/** checkNumber plus a whole-number requirement (precision fields: 0–10 decimals). */
function checkWholeNumber(input: string, { required = false, min, max, label }: { required?: boolean; min?: number; max?: number; label: string }): FieldIssue | null {
  const base = checkNumber(input, { required, min, max, label });
  if (base) return base;
  const raw = input.trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    const rounded = Math.round(n);
    return { message: `The ${label} must be a whole number.`, suggestion: { label: `Use ${rounded}`, value: String(rounded) } };
  }
  return null;
}

/**
 * Fee/margin rates are stored as fractions (0.0005 = 0.05%). "0.05" typed
 * meaning "0.05%" is a common slip — warn and suggest dividing by 100.
 */
function checkFeeRate(input: string, label: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return null;
  const n = Number(raw.replace(/[,\s%]/g, ""));
  if (!Number.isFinite(n)) return { message: `"${raw}" isn't a number.` };
  if (n < 0) return { message: `The ${label} can't be negative.` };
  if (n >= 0.01) {
    const suggestion = Number((n / 100).toPrecision(10));
    return {
      severity: "warning",
      message: `${label} is a fraction (0.0005 = 0.05%), not a percentage. "${raw}" would be a ${(n * 100).toFixed(2)}% fee — did you mean ${suggestion}?`,
      suggestion: { label: `Use ${suggestion}`, value: String(suggestion) },
    };
  }
  return null;
}

/* -------------------------------- Forex pair -------------------------------- */

export type ForexFieldKey = "symbol" | "baseAsset" | "quoteCurrency" | "contractSize" | "pipSize" | "tickSize" | "pricePrecision" | "quantityPrecision" | "minQuantity" | "commissionPerLot";
export type ForexFieldIssues = Partial<Record<ForexFieldKey, FieldIssue>>;

export type ForexFormValues = {
  symbol: string;
  baseAsset: string;
  quoteCurrency: string;
  contractSize: string;
  pipSize: string;
  tickSize: string;
  pricePrecision: string;
  quantityPrecision: string;
  minQuantity: string;
  commissionPerLot: string;
};

/** "eur/usd", "EUR-USD", "eurusd" → { symbol: "EURUSD", base: "EUR", quote: "USD" }. null when it isn't 6 letters. */
export function parseForexSymbol(input: string): { symbol: string; base: string; quote: string } | null {
  const letters = input.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.length !== 6) return null;
  return { symbol: letters, base: letters.slice(0, 3), quote: letters.slice(3) };
}

/** Pip size has to match the price decimals for a pair (0.01 needs ≥2, 0.0001 needs ≥4). */
function pipDecimals(pipSize: number): number {
  return Math.max(0, Math.ceil(-Math.log10(pipSize) - 1e-9));
}

/**
 * Every problem in the Forex pair dialog. `existingSymbols` excludes the
 * instrument being edited (if any) — anything left is a clash.
 */
export function validateForexPairForm(v: ForexFormValues, existingSymbols: string[]): ForexFieldIssues {
  const issues: ForexFieldIssues = {};
  const set = (k: ForexFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };
  const taken = new Set(existingSymbols.map((s) => s.toUpperCase()));

  const rawSymbol = v.symbol.trim();
  const parsed = parseForexSymbol(rawSymbol);
  if (!rawSymbol) {
    set("symbol", { message: "Enter the pair's symbol, e.g. EURUSD." });
  } else if (!parsed) {
    set("symbol", { message: `"${rawSymbol}" isn't 6 letters (base currency then quote currency), e.g. EURUSD.` });
  } else if (parsed.base === parsed.quote) {
    set("symbol", { message: "The base and quote currencies must differ." });
  } else if (rawSymbol !== parsed.symbol) {
    set("symbol", { message: "Use the 6-letter symbol, no spaces or separators.", suggestion: { label: `Use ${parsed.symbol}`, value: parsed.symbol } });
  } else if (taken.has(parsed.symbol)) {
    set("symbol", { message: `${parsed.symbol} is already configured. Edit or reactivate it instead.` });
  }

  const base = v.baseAsset.trim().toUpperCase();
  if (!base) set("baseAsset", { message: "Enter the base currency, e.g. EUR." });
  else if (!/^[A-Z]{3}$/.test(base)) set("baseAsset", { message: "Use a three-letter currency code, e.g. EUR." });

  const quote = v.quoteCurrency.trim().toUpperCase();
  if (!quote) set("quoteCurrency", { message: "Enter the quote currency, e.g. USD." });
  else if (!/^[A-Z]{3}$/.test(quote)) set("quoteCurrency", { message: "Use a three-letter currency code, e.g. USD." });
  else if (base && base === quote) set("quoteCurrency", { message: "The quote currency must differ from the base currency." });

  set("contractSize", checkPositive(v.contractSize, "contract size"));

  const pip = checkPositive(v.pipSize, "pip size");
  if (pip) {
    set("pipSize", pip);
  } else {
    const n = Number(v.pipSize.trim());
    const jpy = (quote || parsed?.quote) === "JPY";
    const expected = jpy ? 0.01 : 0.0001;
    if (Math.abs(n - expected) > 1e-12) {
      set("pipSize", {
        severity: "warning",
        message: jpy ? "JPY-quoted pairs usually use a pip size of 0.01." : "Most pairs use a pip size of 0.0001.",
        suggestion: { label: `Use ${expected}`, value: String(expected) },
      });
    }
  }

  if (v.tickSize.trim()) set("tickSize", checkPositive(v.tickSize, "tick size", { required: false }));

  const precision = checkWholeNumber(v.pricePrecision, { required: true, min: 0, max: 10, label: "price precision" });
  if (precision) {
    set("pricePrecision", precision);
  } else {
    const pipN = Number(v.pipSize.trim().replace(/[,\s]/g, ""));
    const precN = Number(v.pricePrecision.trim());
    if (Number.isFinite(pipN) && pipN > 0 && Number.isFinite(precN)) {
      const needed = pipDecimals(pipN);
      if (precN < needed) set("pricePrecision", { message: `A pip of ${pipN} needs at least ${needed} price decimals.`, suggestion: { label: `Use ${needed}`, value: String(needed) } });
    }
  }

  set("quantityPrecision", checkWholeNumber(v.quantityPrecision, { required: true, min: 0, max: 10, label: "lot decimals" }));
  if (v.minQuantity.trim()) set("minQuantity", checkPositive(v.minQuantity, "minimum size", { required: false }));
  if (v.commissionPerLot.trim()) set("commissionPerLot", checkNumber(v.commissionPerLot, { min: 0, label: "commission per lot" }));

  return issues;
}

export const FOREX_FIELD_LABELS: Record<ForexFieldKey, string> = {
  symbol: "Symbol",
  baseAsset: "Base currency",
  quoteCurrency: "Quote currency",
  contractSize: "Contract size",
  pipSize: "Pip size",
  tickSize: "Tick size",
  pricePrecision: "Price decimals",
  quantityPrecision: "Lot decimals",
  minQuantity: "Minimum size",
  commissionPerLot: "Commission per lot",
};

/* ----------------------------- Crypto instrument ---------------------------- */

export type CryptoFieldKey =
  | "symbol"
  | "contractSize"
  | "tickSize"
  | "pricePrecision"
  | "quantityPrecision"
  | "minQuantity"
  | "settlementCurrency"
  | "makerFeeRate"
  | "takerFeeRate"
  | "marginRate";
export type CryptoFieldIssues = Partial<Record<CryptoFieldKey, FieldIssue>>;

export type CryptoFormValues = {
  symbol: string;
  baseAsset: string;
  contractType: "linear" | "inverse";
  settlementCurrency: string;
  contractSize: string;
  tickSize: string;
  pricePrecision: string;
  quantityPrecision: string;
  minQuantity: string;
  makerFeeRate: string;
  takerFeeRate: string;
  marginRate: string;
};

export function validateCryptoInstrumentForm(v: CryptoFormValues): CryptoFieldIssues {
  const issues: CryptoFieldIssues = {};
  const set = (k: CryptoFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };

  if (!v.symbol.trim()) set("symbol", { message: "Give the instrument a symbol, e.g. BTCUSDT." });

  set("contractSize", checkPositive(v.contractSize, "contract size"));
  if (v.tickSize.trim()) set("tickSize", checkPositive(v.tickSize, "tick size", { required: false }));
  set("pricePrecision", checkWholeNumber(v.pricePrecision, { required: true, min: 0, max: 10, label: "price precision" }));
  set("quantityPrecision", checkWholeNumber(v.quantityPrecision, { required: true, min: 0, max: 10, label: "quantity precision" }));
  if (v.minQuantity.trim()) set("minQuantity", checkPositive(v.minQuantity, "minimum quantity", { required: false }));

  if (v.contractType === "inverse") {
    const base = v.baseAsset.trim().toUpperCase();
    const settles = v.settlementCurrency.trim().toUpperCase();
    if (base && settles !== base) {
      set("settlementCurrency", { message: "Inverse contracts settle in the base asset.", suggestion: { label: `Use ${base}`, value: base } });
    } else if (!settles) {
      set("settlementCurrency", { message: "Enter the settlement currency.", ...(base ? { suggestion: { label: `Use ${base}`, value: base } } : {}) });
    }
  } else if (!v.settlementCurrency.trim()) {
    set("settlementCurrency", { message: "Enter the settlement currency." });
  }

  set("makerFeeRate", checkFeeRate(v.makerFeeRate, "Maker fee rate"));
  set("takerFeeRate", checkFeeRate(v.takerFeeRate, "Taker fee rate"));
  // Margin rates are legitimately in the 0.01–0.5 range (1%–50%), so they don't get the "meant as a percent" warning.
  if (v.marginRate.trim()) set("marginRate", checkNumber(v.marginRate, { min: 0, max: 1, label: "margin rate" }));

  return issues;
}

export const CRYPTO_FIELD_LABELS: Record<CryptoFieldKey, string> = {
  symbol: "Symbol",
  contractSize: "Contract size",
  tickSize: "Tick size",
  pricePrecision: "Price precision",
  quantityPrecision: "Quantity precision",
  minQuantity: "Minimum quantity",
  settlementCurrency: "Settlement currency",
  makerFeeRate: "Maker fee rate",
  takerFeeRate: "Taker fee rate",
  marginRate: "Margin rate",
};

/* ------------------------------ Strategy / setup ---------------------------- */

export type StrategyFieldKey = "name" | "assetClasses" | "checklist";
export type StrategyFieldIssues = Partial<Record<StrategyFieldKey, FieldIssue>>;

export type StrategyFormValues = { kind: "strategy" | "setup"; name: string; assetClasses: string[]; checklistLines: string[] };
export type ExistingStrategy = { id: string; kind: "strategy" | "setup"; name: string };

/** Blank lines inside the checklist (not just a trailing one from the textarea) are flagged. */
function blankChecklistLines(lines: string[]): boolean {
  const trimmedTrailingBlank = [...lines];
  while (trimmedTrailingBlank.length && trimmedTrailingBlank[trimmedTrailingBlank.length - 1].trim() === "") trimmedTrailingBlank.pop();
  return trimmedTrailingBlank.some((l) => l.trim() === "");
}

export function validateStrategyForm(v: StrategyFormValues, existing: ExistingStrategy[], currentId?: string): StrategyFieldIssues {
  const issues: StrategyFieldIssues = {};
  const set = (k: StrategyFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };

  const name = v.name.trim();
  if (!name) set("name", { message: "Give it a name." });
  else if (name.length > 80) set("name", { message: "Keep the name under 80 characters." });
  else {
    const clash = existing.find((e) => e.id !== currentId && e.kind === v.kind && e.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) set("name", { message: `"${name}" already exists.` });
  }

  if (!v.assetClasses.length) set("assetClasses", { message: "Choose at least one asset class." });
  if (blankChecklistLines(v.checklistLines)) set("checklist", { message: "Remove the blank checklist item(s), or fill them in." });

  return issues;
}

export const STRATEGY_FIELD_LABELS: Record<StrategyFieldKey, string> = {
  name: "Name",
  assetClasses: "Asset classes",
  checklist: "Confirmation checklist",
};

/* -------------------------------- Mistake tag -------------------------------- */

export type MistakeFieldKey = "name";
export type MistakeFieldIssues = Partial<Record<MistakeFieldKey, FieldIssue>>;

export type MistakeFormValues = { name: string };
export type ExistingMistake = { id: string; name: string };

export function validateMistakeTagForm(v: MistakeFormValues, existing: ExistingMistake[], currentId?: string): MistakeFieldIssues {
  const issues: MistakeFieldIssues = {};
  const name = v.name.trim();
  if (!name) {
    issues.name = { message: "Give the mistake a name." };
  } else if (name.length > 80) {
    issues.name = { message: "Keep the name under 80 characters." };
  } else {
    const clash = existing.find((e) => e.id !== currentId && e.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) issues.name = { message: `"${name}" already exists.` };
  }
  return issues;
}

export const MISTAKE_FIELD_LABELS: Record<MistakeFieldKey, string> = { name: "Name" };

/* ------------------------------- Import mapping ------------------------------ */

export type ImportMappingIssues = Partial<Record<TargetField, FieldIssue>>;

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Overlap-coefficient similarity between a field's label and a CSV header, plus a substring bonus. 0–~1.3. */
function headerSimilarity(label: string, header: string): number {
  const a = new Set(tokenize(label));
  const b = new Set(tokenize(header));
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common += 1;
  const overlap = common / Math.min(a.size, b.size);
  const la = label.toLowerCase().replace(/\s+/g, "");
  const lb = header.toLowerCase().replace(/\s+/g, "");
  const substr = la.includes(lb) || lb.includes(la) ? 0.3 : 0;
  return overlap + substr;
}

/** The header that best matches a target field's label, or null when nothing scores well enough. */
export function fuzzyMatchHeader(fieldLabel: string, headers: string[]): string | null {
  let best: { header: string; score: number } | null = null;
  for (const header of headers) {
    const score = headerSimilarity(fieldLabel, header);
    if (score > 0 && (!best || score > best.score)) best = { header, score };
  }
  return best && best.score >= 0.33 ? best.header : null;
}

/**
 * Every required target field that isn't mapped to a column, with the best
 * guess among the file's own headers (fuzzy match on the header text) as a
 * one-click fix.
 */
export function validateImportMapping(
  mapping: Partial<Record<TargetField, string>>,
  headers: string[],
  requiredFields: TargetField[],
  fieldLabels: Record<TargetField, string>,
): ImportMappingIssues {
  const issues: ImportMappingIssues = {};
  const used = new Set(Object.values(mapping).filter((h): h is string => !!h));
  for (const field of requiredFields) {
    if (mapping[field]) continue;
    const candidates = headers.filter((h) => !used.has(h));
    const guess = fuzzyMatchHeader(fieldLabels[field], candidates.length ? candidates : headers);
    issues[field] = guess
      ? { message: `Map a column for “${fieldLabels[field]}”.`, suggestion: { label: `Use "${guess}"`, value: guess } }
      : { message: `Map a column for “${fieldLabels[field]}” — nothing in the file looks like it.` };
  }
  return issues;
}

/* --------------------------- Import sample-row parsing ------------------------ */

export type SampleRowIssue = { row: number; field: TargetField; message: string };

/** Same cleanup as the commit-time parser (lib/journal/import/mapping.ts `num`), kept in sync by eye: strips commas/spaces, "(1)" → "-1". */
function parseSampleNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[, ]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (cleaned === "" || cleaned === "-") return null;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

const SAMPLE_NUMBER_FIELDS: TargetField[] = ["quantity", "entryPrice", "exitPrice", "stopLoss", "takeProfit", "commission", "financing", "otherCosts", "profit"];
const SAMPLE_DATE_FIELDS: TargetField[] = ["openTime", "closeTime"];

/** Rough check that a date string matches the chosen format well enough to extract y/m/d. Mirrors parseFileDateTime's leniency. */
function looksLikeDate(raw: string, format: DateFormat): boolean {
  const s = raw.trim();
  if (!s) return true; // an empty optional date is not this check's problem
  const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})[ T]?(\d{1,2})?:?(\d{2})?:?(\d{2})?/.exec(s);
  if (!m) return false;
  const [, a, b, c] = m;
  let year: number;
  let month: number;
  let day: number;
  if (format === "iso" || format === "ymd") {
    [year, month, day] = [Number(a), Number(b), Number(c)];
  } else if (format === "dmy") {
    [day, month, year] = [Number(a), Number(b), Number(c)];
  } else {
    [month, day, year] = [Number(a), Number(b), Number(c)];
  }
  if (year < 100) year += 2000;
  return year > 1970 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/**
 * Tries the mapping, date format and number format against up to `sampleSize`
 * data rows and reports which would fail to import — before committing.
 * `rows` are raw CSV rows (as from parseCsv) matching `headers`.
 */
export function checkSampleRows(
  headers: string[],
  rows: string[][],
  mapping: Partial<Record<TargetField, string>>,
  dateFormat: DateFormat,
  sampleSize = 20,
): SampleRowIssue[] {
  const out: SampleRowIssue[] = [];
  const colIndex = new Map(headers.map((h, i) => [h, i] as const));
  const sample = rows.slice(0, sampleSize);
  sample.forEach((cells, idx) => {
    if (cells.every((c) => c.trim() === "")) return;
    const rowNum = idx + 1;
    const get = (field: TargetField): string | undefined => {
      const header = mapping[field];
      if (!header) return undefined;
      const i = colIndex.get(header);
      return i === undefined ? undefined : cells[i];
    };
    for (const field of SAMPLE_DATE_FIELDS) {
      const raw = get(field);
      if (raw && raw.trim() && !looksLikeDate(raw, dateFormat)) {
        out.push({ row: rowNum, field, message: `"${raw}" doesn't match the chosen date format.` });
      }
    }
    for (const field of SAMPLE_NUMBER_FIELDS) {
      const raw = get(field);
      if (raw && raw.trim() && parseSampleNumber(raw) === null) {
        out.push({ row: rowNum, field, message: `"${raw}" isn't a number.` });
      }
    }
  });
  return out;
}
