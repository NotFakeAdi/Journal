/**
 * Field-by-field checks for the free-text forms: the daily journal, reviews
 * (new-review period picker and completion), and the search / compare
 * inputs. Pure and safe in Server and Client Components, so the server
 * actions can reuse the same limits and the UI can show the same message
 * while typing. Follows the shared pattern in lib/journal/account-validation.ts
 * (don't duplicate that file's checks — import them).
 */
import type { FieldIssue } from "./account-validation";
import { PLAN_FOLLOWED, type ReviewKind } from "./constants";
import { defaultReviewPeriod, isDateKey, periodState, reviewPeriod } from "./reports";

export type { FieldIssue } from "./account-validation";

/* ------------------------------ character limits --------------------------- */

export type CharCount = { count: number; limit: number; over: number };

/** Null until the field has passed 80% of its limit — the point at which the counter should appear. */
export function charCountInfo(text: string, limit: number): CharCount | null {
  const count = text.length;
  if (count < limit * 0.8) return null;
  return { count, limit, over: Math.max(0, count - limit) };
}

/** Over the limit is an error saying how many characters to remove, with a one-click trim. */
export function checkTextLimit(text: string, limit: number, label: string): FieldIssue | null {
  const over = text.length - limit;
  if (over <= 0) return null;
  return {
    message: `${label} is ${over} character${over === 1 ? "" : "s"} over the ${limit.toLocaleString()}-character limit. Remove ${over} character${over === 1 ? "" : "s"}.`,
    suggestion: { label: "Trim to limit", value: text.slice(0, limit) },
  };
}

/* -------------------------------- daily journal ----------------------------- */

/** Server limits from the zod schema in lib/journal/actions/daily.ts — kept here so the UI and server agree. */
export const DAILY_TEXT_LIMITS = {
  marketOutlook: 5000,
  preMarketPlan: 5000,
  htfBias: 2000,
  keyLevels: 2000,
  liquidityObjectives: 2000,
  expectedSetups: 2000,
  psychology: 5000,
  mistakes: 5000,
  lessons: 5000,
  reflection: 5000,
} as const;

export type DailyTextKey = keyof typeof DAILY_TEXT_LIMITS;
export type DailyFieldKey = DailyTextKey | "journalDate" | "ruleCompliance";

export type DailyFormValues = Record<DailyTextKey, string> & { journalDate: string; ruleCompliance: string };

export const DAILY_FIELD_LABELS: Record<DailyFieldKey, string> = {
  journalDate: "Date",
  marketOutlook: "Market outlook",
  preMarketPlan: "Pre-market plan",
  htfBias: "HTF bias",
  keyLevels: "Key levels",
  liquidityObjectives: "Liquidity objectives",
  expectedSetups: "Expected setups",
  ruleCompliance: "Rule compliance",
  psychology: "Psychological condition",
  mistakes: "Mistakes",
  lessons: "Lessons",
  reflection: "End-of-day reflection",
};

/** A real date is required; a future day is allowed but probably a mistake. */
export function checkDailyDate(input: string, today: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return { message: "Pick a date." };
  if (!isDateKey(raw)) return { message: "Enter a real date." };
  if (raw > today) {
    return { severity: "warning", message: "Planning ahead? This is a future day.", suggestion: { label: `Use today (${today})`, value: today } };
  }
  return null;
}

/** Defensive: the UI offers only these three via a <select>, but keep the rule checkable and testable. */
export function checkRuleCompliance(value: string): FieldIssue | null {
  if (!value) return null;
  return (PLAN_FOLLOWED as readonly string[]).includes(value) ? null : { message: "Rule compliance must be yes, partial or no." };
}

/** Every problem in the daily journal form, keyed by field. `today` is YYYY-MM-DD in the journal's time zone. */
export function validateDailyJournal(values: DailyFormValues, today: string): Partial<Record<DailyFieldKey, FieldIssue>> {
  const issues: Partial<Record<DailyFieldKey, FieldIssue>> = {};
  const set = (k: DailyFieldKey, issue: FieldIssue | null) => {
    if (issue) issues[k] = issue;
  };
  set("journalDate", checkDailyDate(values.journalDate, today));
  set("ruleCompliance", checkRuleCompliance(values.ruleCompliance));
  for (const key of Object.keys(DAILY_TEXT_LIMITS) as DailyTextKey[]) {
    set(key, checkTextLimit(values[key], DAILY_TEXT_LIMITS[key], DAILY_FIELD_LABELS[key]));
  }
  return issues;
}

/** Mirrors lib/media/service.ts' MAX_UPLOAD_BYTES (server-only, so duplicated here for instant client-side feedback). */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** Lets the screenshots field reject an oversized image before it is even sent, instead of waiting on the server. */
export function checkImageSize(filename: string, bytes: number): FieldIssue | null {
  if (bytes <= MAX_IMAGE_BYTES) return null;
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  return { message: `“${filename}” is ${mb} MB — images must be 4 MB or smaller.` };
}

/* ---------------------------------- reviews ---------------------------------- */

/** Server limit from the zod schema in lib/journal/actions/reviews.ts (one entry per reflection section). */
export const REVIEW_SECTION_LIMIT = 20_000;

export function checkReviewSection(text: string, label: string): FieldIssue | null {
  return checkTextLimit(text, REVIEW_SECTION_LIMIT, label);
}

/**
 * The period containing `dateInput` must be real. A period that hasn't
 * started yet is an error (the server refuses it outright); one that is
 * already open and the current week/month a warning that says it stays
 * provisional.
 */
export function checkReviewPeriodDate(kind: ReviewKind, dateInput: string, today: string): FieldIssue | null {
  const raw = dateInput.trim();
  if (!raw) return { message: "Pick a date." };
  if (!isDateKey(raw)) return { message: "Enter a real date." };
  const period = reviewPeriod(kind, raw);
  const status = periodState(period, today).status;
  if (status === "future") {
    const fallback = defaultReviewPeriod(kind, today).start;
    return { message: "That whole period is in the future.", suggestion: { label: "Use the current period", value: fallback } };
  }
  if (status === "provisional") {
    return { severity: "warning", message: "This period hasn't ended yet — it will stay provisional until it does." };
  }
  return null;
}

/** Why "Mark complete" is disabled, shown as a title/tooltip and as a line under the button. */
export function completionUnavailableMessage(endsOn: string): string {
  return `Mark complete becomes available on ${endsOn}, once the period has ended.`;
}

/* ------------------------------- search & compare ----------------------------- */

/** A note, not an error — search still runs, it's just unlikely to be useful yet. */
export function searchQueryNote(query: string): string | null {
  const len = query.trim().length;
  return len > 0 && len < 2 ? "Type at least 2 characters for a useful search." : null;
}

/** Comparing a trade against itself is always a mistake. */
export function checkCompareSelection(aId: string, bId: string): FieldIssue | null {
  if (!aId || !bId || aId !== bId) return null;
  return { message: "That's the same trade on both sides. Pick a different trade for one of them." };
}
