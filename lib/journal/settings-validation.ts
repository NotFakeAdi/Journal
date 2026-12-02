/**
 * Field-by-field checks for the Settings, Access and Sharing forms, with a
 * suggested correction where one can be inferred. Pure and safe in Server and
 * Client Components — same recipe as lib/journal/account-validation.ts
 * (docs/VALIDATION.md): the form shows every problem at once, the server
 * action runs the same normalisers so typed shorthand is accepted.
 *
 * Deliberately does NOT import lib/auth/password.ts or lib/share/codes.ts:
 * both pull in `node:crypto` at module scope, and this file is imported by
 * client components, so re-importing them risks dragging a Node builtin into
 * the browser bundle. The two rules this file borrows from them
 * (ACCESS_CODE_MIN_LENGTH, "no repeated character", and the custom-expiry
 * date math) are small and reproduced here verbatim with a note to keep them
 * in sync if lib/auth/password.ts or lib/share/codes.ts ever change.
 */

import { checkCurrency, checkNumber, checkTimeZone, isRealDate, normalizeCurrency, type FieldIssue } from "./account-validation";
import type { JournalSettings } from "./settings-schema";

/* ------------------------------ journal settings ------------------------- */

export type SessionKey = "asia" | "london" | "new_york";
const SESSION_KEYS: SessionKey[] = ["asia", "london", "new_york"];
const SESSION_LABELS: Record<SessionKey, string> = { asia: "Asia", london: "London", new_york: "New York" };

export type SettingsFieldKey =
  | "reportingCurrency"
  | "timeZone"
  | "breakevenR"
  | "breakevenAmount"
  | `session:${SessionKey}:timeZone`
  | `session:${SessionKey}:start`
  | `session:${SessionKey}:end`;

export type SettingsFieldIssues = Partial<Record<SettingsFieldKey, FieldIssue>>;

function checkHHMM(value: string, label: string): FieldIssue | null {
  const raw = value.trim();
  if (!raw) return { message: `Enter ${label}.` };
  if (!/^\d{2}:\d{2}$/.test(raw)) return { message: "Use a 24-hour time such as 09:00 or 17:30.", suggestion: { label: "Use 00:00", value: "00:00" } };
  const [h, m] = raw.split(":").map(Number);
  if (h > 23 || m > 59) return { message: "Use a time between 00:00 and 23:59." };
  return null;
}

function checkBreakevenR(n: number): FieldIssue | null {
  if (!Number.isFinite(n)) return { message: "Enter a number." };
  if (n < 0) return { message: "Breakeven R can't be negative.", suggestion: { label: "Use 0", value: "0" } };
  if (n > 1) return { message: "Breakeven R must be 1 or less.", suggestion: { label: "Use 1", value: "1" } };
  if (n > 0.25) {
    return {
      severity: "warning",
      message: "That's unusually high for a breakeven band — most trading plans keep this well under 0.25R.",
      suggestion: { label: "Use 0.25", value: "0.25" },
    };
  }
  return null;
}

function checkBreakevenAmount(n: number): FieldIssue | null {
  if (!Number.isFinite(n)) return { message: "Enter a number." };
  if (n < 0) return { message: "Breakeven amount can't be negative.", suggestion: { label: "Use 0", value: "0" } };
  return null;
}

/** Every problem in the Journal settings form, keyed by field. */
export function validateSettingsForm(v: JournalSettings): SettingsFieldIssues {
  const issues: SettingsFieldIssues = {};
  const set = (k: SettingsFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };

  set("reportingCurrency", checkCurrency(v.reportingCurrency));
  set("timeZone", checkTimeZone(v.timeZone));
  set("breakevenR", checkBreakevenR(v.breakevenR));
  set("breakevenAmount", checkBreakevenAmount(v.breakevenAmount));

  for (const key of SESSION_KEYS) {
    const window = v.sessions[key];
    set(`session:${key}:timeZone`, checkTimeZone(window.timeZone));
    const startIssue = checkHHMM(window.start, `the ${SESSION_LABELS[key]} session start`);
    const endIssue = checkHHMM(window.end, `the ${SESSION_LABELS[key]} session end`);
    set(`session:${key}:start`, startIssue);
    set(`session:${key}:end`, endIssue);
    if (!startIssue && !endIssue && window.start.trim() === window.end.trim()) {
      set(`session:${key}:end`, { message: "Start and end can't be the same time." });
    }
  }
  return issues;
}

function buildSettingsFieldLabels(): Record<SettingsFieldKey, string> {
  const labels = {
    reportingCurrency: "Reporting currency",
    timeZone: "Time zone",
    breakevenR: "Breakeven R",
    breakevenAmount: "Breakeven amount",
  } as Record<SettingsFieldKey, string>;
  for (const key of SESSION_KEYS) {
    labels[`session:${key}:timeZone`] = `${SESSION_LABELS[key]} session time zone`;
    labels[`session:${key}:start`] = `${SESSION_LABELS[key]} session start`;
    labels[`session:${key}:end`] = `${SESSION_LABELS[key]} session end`;
  }
  return labels;
}

export const SETTINGS_FIELD_LABELS: Record<SettingsFieldKey, string> = buildSettingsFieldLabels();

/* ---------------------------------- FX rates ------------------------------ */

export type FxRateFieldKey = "fromCurrency" | "toCurrency" | "rate" | "asOf";
export type FxRateFormValues = { fromCurrency: string; toCurrency: string; rate: string; asOf: string };

/**
 * Rough USD value of one unit of each currency — a static sanity-check
 * table, not a live rate feed. Used only to flag a rate that looks like it
 * was entered the wrong way round (e.g. 0.92 typed for EURUSD, which trades
 * close to 1.08). Unknown currencies are simply skipped, never guessed at.
 */
const APPROX_USD_VALUE: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CHF: 1.11,
  AUD: 0.65,
  NZD: 0.6,
  CAD: 0.73,
  JPY: 1 / 150,
  CNY: 0.14,
  HKD: 0.128,
  SGD: 0.74,
  INR: 0.012,
  KRW: 0.00072,
  SEK: 0.095,
  NOK: 0.091,
  DKK: 0.145,
  PLN: 0.25,
  CZK: 0.043,
  HUF: 0.0027,
  TRY: 0.029,
  ZAR: 0.055,
  MXN: 0.05,
  BRL: 0.17,
  AED: 0.272,
  SAR: 0.267,
  THB: 0.028,
  IDR: 0.000062,
  PHP: 0.018,
  MYR: 0.22,
  VND: 0.0000395,
  PKR: 0.0036,
  BDT: 0.0084,
  NGN: 0.00062,
  EGP: 0.0205,
  // USD-pegged stablecoins.
  USDT: 1,
  USDC: 1,
  BUSD: 1,
  DAI: 1,
  TUSD: 1,
};

function formatRate(n: number): string {
  if (!Number.isFinite(n)) return "";
  return n.toFixed(6).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Flags a rate that is a much better fit for the reverse pair, suggesting 1/rate. */
function checkInvertedRate(from: string, to: string, rate: number): FieldIssue | null {
  const a = APPROX_USD_VALUE[from];
  const b = APPROX_USD_VALUE[to];
  if (a === undefined || b === undefined || rate <= 0) return null;
  const expected = a / b;
  if (!Number.isFinite(expected) || expected <= 0) return null;

  const errOriginal = Math.abs(Math.log(rate / expected));
  const errInverse = Math.abs(Math.log(1 / rate / expected));
  const POOR_FIT = Math.log(1.15); // more than ~15% off
  const GOOD_FIT = Math.log(1.1); // within ~10%
  if (errOriginal > POOR_FIT && errInverse < GOOD_FIT && errInverse < errOriginal) {
    const inverse = formatRate(1 / rate);
    return {
      severity: "warning",
      message: `That looks like the ${to}→${from} rate, not ${from}→${to} — ${from}${to} doesn't usually trade there.`,
      suggestion: { label: `Use ${inverse}`, value: inverse },
    };
  }
  return null;
}

function checkFxDate(input: string, today: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return { message: "Pick a date." };
  if (!isRealDate(raw)) return { message: "Enter a real date." };
  if (raw > today) return { severity: "warning", message: "That date is in the future.", suggestion: { label: `Use today (${today})`, value: today } };
  return null;
}

/** Every problem in the FX rate form, keyed by field. `today` is YYYY-MM-DD. */
export function validateFxRateForm(v: FxRateFormValues, today: string): Partial<Record<FxRateFieldKey, FieldIssue>> {
  const issues: Partial<Record<FxRateFieldKey, FieldIssue>> = {};
  const set = (k: FxRateFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };

  set("fromCurrency", checkCurrency(v.fromCurrency));
  set("toCurrency", checkCurrency(v.toCurrency));
  if (!issues.fromCurrency && !issues.toCurrency) {
    const from = normalizeCurrency(v.fromCurrency);
    const to = normalizeCurrency(v.toCurrency);
    if (from === to) set("toCurrency", { message: "Pick two different currencies." });
  }

  const rateIssue = checkNumber(v.rate, { required: true, min: 0, label: "rate" });
  if (rateIssue) {
    set("rate", rateIssue);
  } else {
    const n = Number(v.rate.trim());
    if (n <= 0) set("rate", { message: "The rate must be greater than zero." });
    else if (!issues.fromCurrency && !issues.toCurrency) set("rate", checkInvertedRate(normalizeCurrency(v.fromCurrency), normalizeCurrency(v.toCurrency), n));
  }

  set("asOf", checkFxDate(v.asOf, today));
  return issues;
}

export const FX_RATE_FIELD_LABELS: Record<FxRateFieldKey, string> = {
  fromCurrency: "From",
  toCurrency: "To",
  rate: "Rate",
  asOf: "As of",
};

/* ------------------------------ access code -------------------------------- */

/** Mirrors lib/auth/password.ts ACCESS_CODE_MIN_LENGTH — keep in sync if that changes. */
export const ACCESS_CODE_MIN_LENGTH = 8;
const ACCESS_CODE_MAX_LENGTH = 256;

/** Mirrors lib/auth/password.ts validateAccessCode, reproduced so this file never imports node:crypto. */
function checkAccessCodeRule(code: string): string | null {
  const value = code.trim();
  if (value.length < ACCESS_CODE_MIN_LENGTH) return `Use at least ${ACCESS_CODE_MIN_LENGTH} characters.`;
  if (value.length > ACCESS_CODE_MAX_LENGTH) return `Use at most ${ACCESS_CODE_MAX_LENGTH} characters.`;
  if (/^(.)\1+$/.test(value)) return "A code cannot be a single repeated character.";
  return null;
}

export type ChangeCodeFieldKey = "current" | "next" | "confirm";

/** Every problem in the "change access code" form, keyed by field. Never echoes the typed code. */
export function validateChangeCodeForm(v: { current: string; next: string; confirm: string }): Partial<Record<ChangeCodeFieldKey, FieldIssue>> {
  const issues: Partial<Record<ChangeCodeFieldKey, FieldIssue>> = {};
  if (!v.current) issues.current = { message: "Enter your current code." };

  const weak = checkAccessCodeRule(v.next);
  if (weak) {
    issues.next = { message: weak };
  } else if (v.current && v.next.trim() === v.current.trim()) {
    issues.next = { message: "The new code is the same as the current one." };
  }

  if (v.next || v.confirm) {
    if (v.next.trim() !== v.confirm.trim()) issues.confirm = { message: "Codes don't match yet." };
  }
  return issues;
}

export const CHANGE_CODE_FIELD_LABELS: Record<ChangeCodeFieldKey, string> = {
  current: "Current code",
  next: "New code",
  confirm: "Confirm new code",
};

/** Length-based strength hint for the new code. Neutral or "ok" only — never a warning or error colour. */
export function codeStrengthHint(code: string): { label: string; tone: "neutral" | "ok" } | null {
  const len = code.trim().length;
  if (len < ACCESS_CODE_MIN_LENGTH) return null; // the required-length error already covers this
  if (len >= 16) return { label: "Strong — 16 or more characters", tone: "ok" };
  return { label: `Okay — ${len} characters`, tone: "neutral" };
}

/* --------------------------------- shares ---------------------------------- */

export type ShareExpiryChoice = "none" | "1" | "7" | "30" | "custom";

export type ShareFieldKey = "resource" | "title" | "code" | "expiresOn";

export type ShareFormValues = {
  resourceType: "trade" | "weekly_review" | "monthly_review" | "report";
  /** True when a trade/review is selected, or the resource type is "report" (which needs none). */
  resourceChosen: boolean;
  /** The title that will actually be saved — typed title, or the form's own default once trimmed. */
  effectiveTitle: string;
  codeMode: "generate" | "own";
  code: string;
  expiry: ShareExpiryChoice;
  expiresOn: string;
};

/** Mirrors lib/share/codes.ts resolveExpiry's custom-date math, reproduced so this file never imports node:crypto. */
function checkShareExpiry(customDate: string, now: Date): FieldIssue | null {
  const raw = customDate.trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { message: "Pick an expiry date." };
  if (!isRealDate(raw)) return { message: "Enter a real date." };
  const end = new Date(`${raw}T23:59:59.999Z`);
  if (Number.isNaN(end.getTime())) return { message: "Enter a real date." };
  if (end.getTime() <= now.getTime()) return { message: "The expiry date must be in the future." };
  return null;
}

/** Every problem in the "create share" form, keyed by field. `now` defaults to the real time; tests pass a fixed one. */
export function validateShareCreateForm(v: ShareFormValues, now: Date = new Date()): Partial<Record<ShareFieldKey, FieldIssue>> {
  const issues: Partial<Record<ShareFieldKey, FieldIssue>> = {};
  if (v.resourceType !== "report" && !v.resourceChosen) issues.resource = { message: "Choose what to share." };
  if (!v.effectiveTitle.trim()) issues.title = { message: "Give the share a title." };

  if (v.codeMode === "own") {
    const weak = checkAccessCodeRule(v.code);
    if (weak) issues.code = { message: weak };
  }

  if (v.expiry === "custom") {
    const expiryIssue = checkShareExpiry(v.expiresOn, now);
    if (expiryIssue) issues.expiresOn = expiryIssue;
  }
  return issues;
}

export const SHARE_FIELD_LABELS: Record<ShareFieldKey, string> = {
  resource: "What to share",
  title: "Title",
  code: "Access code",
  expiresOn: "Expiry date",
};
