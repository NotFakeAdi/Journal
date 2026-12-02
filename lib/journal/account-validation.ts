/**
 * Field-by-field checks for the account form, with a suggested correction
 * where one can be inferred ("$" → USD, "UTC+5.30" → Asia/Kolkata). Pure and
 * safe in Server and Client Components: the form shows every problem at once,
 * the server action runs the same normalisers so typed shorthand is accepted.
 */

/** "error" blocks saving (red); "warning" is allowed but probably a mistake (amber). Default: error. */
export type FieldIssue = { message: string; suggestion?: { label: string; value: string }; severity?: "error" | "warning" };
export type FieldIssues = Partial<Record<AccountFieldKey, FieldIssue>>;

export type AccountFieldKey =
  | "nickname"
  | "platform"
  | "accountSize"
  | "currency"
  | "startingBalance"
  | "recordedBalance"
  | "recordedEquity"
  | "purchaseDate"
  | "purchaseFee"
  | "purchaseCurrency"
  | "timezone"
  | "dailyResetTime"
  | "warningThresholdPct"
  | "phases";

/* ------------------------------ currencies -------------------------------- */

const CURRENCY_SYMBOLS: Record<string, string> = {
  $: "USD",
  US$: "USD",
  USD$: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
  "₹": "INR",
  RS: "INR",
  "A$": "AUD",
  AU$: "AUD",
  "C$": "CAD",
  CA$: "CAD",
  "NZ$": "NZD",
  "S$": "SGD",
  "HK$": "HKD",
  FR: "CHF",
  CHF: "CHF",
  "₿": "BTC",
  DOLLAR: "USD",
  DOLLARS: "USD",
  EURO: "EUR",
  EUROS: "EUR",
  POUND: "GBP",
  RUPEE: "INR",
};

/** "$" → "USD", " usd " → "USD". Returns the input upper-cased when no mapping applies. */
export function normalizeCurrency(input: string): string {
  const raw = input.trim().toUpperCase();
  return CURRENCY_SYMBOLS[raw] ?? raw;
}

export function checkCurrency(input: string, { optional = false } = {}): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return optional ? null : { message: "Enter a currency code, e.g. USD." };
  const mapped = CURRENCY_SYMBOLS[raw.toUpperCase()];
  if (mapped && mapped !== raw.toUpperCase()) {
    return { message: `“${raw}” is a symbol, not a currency code.`, suggestion: { label: `Use ${mapped}`, value: mapped } };
  }
  if (!/^[A-Za-z]{3,4}$/.test(raw)) return { message: "Use a 3-letter currency code such as USD, EUR, GBP or USDT.", suggestion: { label: "Use USD", value: "USD" } };
  return null;
}

/* ------------------------------- time zones ------------------------------- */

export function isValidTimeZone(zone: string): boolean {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Common abbreviations people type, mapped to a zone that follows the right daylight-saving rules. */
const ZONE_ALIASES: Record<string, string> = {
  IST: "Asia/Kolkata",
  INDIA: "Asia/Kolkata",
  KOLKATA: "Asia/Kolkata",
  CALCUTTA: "Asia/Kolkata",
  MUMBAI: "Asia/Kolkata",
  DELHI: "Asia/Kolkata",
  "NEW DELHI": "Asia/Kolkata",
  GMT: "Europe/London",
  BST: "Europe/London",
  UK: "Europe/London",
  LONDON: "Europe/London",
  CET: "Europe/Berlin",
  CEST: "Europe/Berlin",
  EST: "America/New_York",
  EDT: "America/New_York",
  ET: "America/New_York",
  NY: "America/New_York",
  NYC: "America/New_York",
  "NEW YORK": "America/New_York",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  JST: "Asia/Tokyo",
  SGT: "Asia/Singapore",
  HKT: "Asia/Hong_Kong",
  GST: "Asia/Dubai",
  DUBAI: "Asia/Dubai",
  AEST: "Australia/Sydney",
  AEDT: "Australia/Sydney",
  PKT: "Asia/Karachi",
  NPT: "Asia/Kathmandu",
};

/** Preferred zone for a fixed UTC offset (minutes) when the user typed an offset instead of a place. */
const OFFSET_ZONES: Record<number, string> = {
  [-600]: "Pacific/Honolulu",
  [-480]: "America/Los_Angeles",
  [-420]: "America/Denver",
  [-360]: "America/Chicago",
  [-300]: "America/New_York",
  [-240]: "America/Halifax",
  [-210]: "America/St_Johns",
  [-180]: "America/Sao_Paulo",
  0: "UTC",
  60: "Europe/Berlin",
  120: "Europe/Athens",
  180: "Europe/Moscow",
  210: "Asia/Tehran",
  240: "Asia/Dubai",
  270: "Asia/Kabul",
  300: "Asia/Karachi",
  330: "Asia/Kolkata",
  345: "Asia/Kathmandu",
  360: "Asia/Dhaka",
  390: "Asia/Yangon",
  420: "Asia/Bangkok",
  480: "Asia/Singapore",
  540: "Asia/Tokyo",
  570: "Australia/Darwin",
  600: "Australia/Sydney",
  720: "Pacific/Auckland",
};

/** "UTC+5.30", "GMT+05:30", "+5:30", "utc 5" → minutes east of UTC, or null. */
export function parseUtcOffset(input: string): number | null {
  const m = input
    .trim()
    .toUpperCase()
    .match(/^(?:UTC|GMT|Z)?\s*([+-−])?\s*(\d{1,2})(?:[:.h ]?(\d{2}))?$/);
  if (!m) return null;
  const sign = m[1] === "-" || m[1] === "−" ? -1 : 1;
  const hours = Number(m[2]);
  const minutes = m[3] ? Number(m[3]) : 0;
  if (hours > 14 || minutes >= 60) return null;
  return sign * (hours * 60 + minutes);
}

/** All IANA zones the runtime knows (for the picker and fuzzy matching). */
export function allTimeZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf ? intl.supportedValuesOf("timeZone") : [];
  } catch {
    return [];
  }
}

/** The best IANA zone for what the user typed, or null when nothing plausible matches. */
export function suggestTimeZone(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase().replace(/_/g, " ").replace(/\s+/g, " ");
  if (ZONE_ALIASES[upper]) return ZONE_ALIASES[upper];
  const offset = parseUtcOffset(raw);
  if (offset !== null) return OFFSET_ZONES[offset] ?? null;
  // Case-insensitive name match: "asia/kolkata", "kolkata", "new york".
  const needle = raw.toLowerCase().replace(/\s+/g, "_");
  const zones = allTimeZones();
  const exact = zones.find((z) => z.toLowerCase() === needle);
  if (exact) return exact;
  const city = zones.find((z) => z.toLowerCase().split("/").pop() === needle);
  if (city) return city;
  const partial = zones.find((z) => z.toLowerCase().includes(needle));
  return partial ?? null;
}

export function checkTimeZone(input: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return { message: "Choose a time zone.", suggestion: { label: "Use UTC", value: "UTC" } };
  if (isValidTimeZone(raw) && !parseUtcOffset(raw)) return null;
  const suggestion = suggestTimeZone(raw);
  const offsetNote = parseUtcOffset(raw) !== null ? " Offsets don't follow daylight-saving changes; pick the place instead." : "";
  return suggestion
    ? { message: `“${raw}” isn't a time zone name.${offsetNote}`, suggestion: { label: `Use ${suggestion}`, value: suggestion } }
    : { message: `“${raw}” isn't a time zone name. Use a place such as Asia/Kolkata, Europe/London or America/New_York.` };
}

/* --------------------------------- numbers -------------------------------- */

/** A typed number: required/min checks, and "1,000" or "$500" get a cleaned suggestion. */
export function checkNumber(input: string, { required = false, min, max, label }: { required?: boolean; min?: number; max?: number; label: string }): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return required ? { message: `Enter the ${label}.` } : null;
  const cleaned = raw.replace(/[,\s$€£₹]/g, "");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { message: `“${raw}” isn't a number.` };
  if (cleaned !== raw) return { message: "Numbers only — no commas, spaces or currency signs.", suggestion: { label: `Use ${cleaned}`, value: cleaned } };
  if (min !== undefined && n < min) return { message: min === 0 ? `The ${label} can't be negative.` : `The ${label} must be at least ${min}.` };
  if (max !== undefined && n > max) return { message: `The ${label} must be at most ${max}.`, suggestion: { label: `Use ${max}`, value: String(max) } };
  return null;
}

/* ---------------------------------- dates --------------------------------- */

export function isRealDate(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function checkPurchaseDate(input: string, today: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return null;
  if (!isRealDate(raw)) return { message: "Enter a real date." };
  if (raw > today) {
    // A future date is usually day and month swapped (12/10 typed for 10/12).
    const [y, m, d] = raw.split("-");
    const swapped = `${y}-${d}-${m}`;
    const ok = Number(d) <= 12 && isRealDate(swapped) && swapped <= today && swapped !== raw;
    return ok
      ? { severity: "warning", message: `That date is in the future. Did you mean ${swapped} (day and month swapped)?`, suggestion: { label: `Use ${swapped}`, value: swapped } }
      : { severity: "warning", message: "That date is in the future.", suggestion: { label: `Use today (${today})`, value: today } };
  }
  return null;
}

/* ------------------------------ whole account ----------------------------- */

export type AccountFormValues = {
  nickname: string;
  platform: string;
  accountSize: string;
  currency: string;
  startingBalance: string;
  recordedBalance: string;
  recordedEquity: string;
  purchaseDate: string;
  purchaseFee: string;
  purchaseCurrency: string;
  timezone: string;
  dailyResetTime: string;
  warningThresholdPct: string;
  phaseNames: string[] | null;
};

/** Every problem in the form, keyed by field. `today` is YYYY-MM-DD in the user's zone. */
export function validateAccountForm(v: AccountFormValues, today: string): FieldIssues {
  const issues: FieldIssues = {};
  const set = (k: AccountFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };

  const nickname = v.nickname.trim();
  set("nickname", !nickname ? { message: "Give the account a nickname, e.g. “FTMO 100k #1”." } : nickname.length > 120 ? { message: "Keep the nickname under 120 characters." } : null);
  set("platform", v.platform.trim().length > 80 ? { message: "Keep the platform under 80 characters." } : null);
  set("accountSize", checkNumber(v.accountSize, { min: 0, label: "account size" }));
  set("currency", checkCurrency(v.currency));
  const start = checkNumber(v.startingBalance, { required: true, min: 0, label: "starting balance" });
  set("startingBalance", start ?? (Number(v.startingBalance) <= 0 ? { message: "Starting balance must be greater than zero." } : null));
  set("recordedBalance", checkNumber(v.recordedBalance, { label: "recorded balance" }));
  set("recordedEquity", checkNumber(v.recordedEquity, { label: "recorded equity" }));
  set("purchaseDate", checkPurchaseDate(v.purchaseDate, today));
  set("purchaseFee", checkNumber(v.purchaseFee, { min: 0, label: "purchase fee" }));
  set("purchaseCurrency", checkCurrency(v.purchaseCurrency, { optional: true }));
  set("timezone", checkTimeZone(v.timezone));
  set("dailyResetTime", /^\d{2}:\d{2}$/.test(v.dailyResetTime.trim()) ? null : { message: "Use a time like 00:00 or 17:00.", suggestion: { label: "Use 00:00", value: "00:00" } });
  set("warningThresholdPct", checkNumber(v.warningThresholdPct, { required: true, min: 1, max: 100, label: "warning threshold" }));
  if (v.phaseNames) {
    if (v.phaseNames.length === 0) set("phases", { message: "Add at least one phase." });
    else if (v.phaseNames.some((n) => !n.trim())) set("phases", { message: "Every phase needs a name." });
  }
  return issues;
}

/** Field labels for the summary next to the submit button. */
export const ACCOUNT_FIELD_LABELS: Record<AccountFieldKey, string> = {
  nickname: "Nickname",
  platform: "Platform",
  accountSize: "Account size",
  currency: "Currency",
  startingBalance: "Starting balance",
  recordedBalance: "Recorded balance",
  recordedEquity: "Recorded equity",
  purchaseDate: "Purchase date",
  purchaseFee: "Purchase fee",
  purchaseCurrency: "Purchase currency",
  timezone: "Time zone",
  dailyResetTime: "Daily reset time",
  warningThresholdPct: "Warning threshold",
  phases: "Phases",
};
