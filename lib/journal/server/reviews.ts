import "server-only";
import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { MONTHLY_REFLECTION_SECTIONS, WEEKLY_REFLECTION_SECTIONS, type AssetClass, type ReviewKind, type ReviewScope } from "../constants";
import {
  defaultReviewPeriod,
  isPeriodStart,
  periodLabel,
  periodState,
  reviewPeriod,
  reviewReport,
  shiftPeriod,
  todayKey,
  type PeriodStatus,
  type ReviewReport,
  type ReviewTrade,
} from "../reports";
import { JournalError, loadJournalSettings } from "./common";
import { loadTradeFacts } from "./facts";

/**
 * Weekly and monthly reviews (tj_reviews). Only the written reflection is
 * stored; every figure is recomputed from trades by `getReviewReport`.
 * One review per (kind, scope, period_start); a stored period never shifts.
 * "Today" is the date in the journal's time zone (settings.timeZone) — the
 * same rule that gives each trade its trade date. Functions that depend on
 * today take an optional `now` (tests); actions never pass it.
 */

export type ReviewRow = typeof schema.tjReviews.$inferSelect;

export type ReviewSummary = {
  id: string;
  kind: ReviewKind;
  scope: ReviewScope;
  periodStart: string;
  periodEnd: string;
  title: string;
  completedAt: string | null;
  updatedAt: string;
  /** Sections with any text. */
  written: number;
  sections: number;
};

export function sectionsFor(kind: ReviewKind): readonly (readonly [string, string])[] {
  return kind === "weekly" ? WEEKLY_REFLECTION_SECTIONS : MONTHLY_REFLECTION_SECTIONS;
}

function summary(row: ReviewRow): ReviewSummary {
  const kind = row.kind as ReviewKind;
  const keys = sectionsFor(kind).map(([k]) => k);
  return {
    id: row.id,
    kind,
    scope: row.scope as ReviewScope,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    title: row.title,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    written: keys.filter((k) => (row.reflection?.[k] ?? "").trim().length > 0).length,
    sections: keys.length,
  };
}

export async function journalToday(now: Date = new Date()): Promise<{ today: string; timeZone: string }> {
  const { timeZone } = await loadJournalSettings();
  return { today: todayKey(now, timeZone), timeZone };
}

export async function listReviews(filter: { kind?: ReviewKind; scope?: ReviewScope } = {}): Promise<ReviewSummary[]> {
  const where: SQL[] = [];
  if (filter.kind) where.push(eq(schema.tjReviews.kind, filter.kind));
  if (filter.scope) where.push(eq(schema.tjReviews.scope, filter.scope));
  const rows = await db()
    .select()
    .from(schema.tjReviews)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.tjReviews.periodStart), schema.tjReviews.kind, schema.tjReviews.scope);
  return rows.map(summary);
}

export async function getReview(id: string): Promise<ReviewRow | null> {
  const [row] = await db().select().from(schema.tjReviews).where(eq(schema.tjReviews.id, id)).limit(1);
  return row ?? null;
}

export async function getReviewByPeriod(kind: ReviewKind, scope: ReviewScope, periodStart: string): Promise<ReviewRow | null> {
  const [row] = await db()
    .select()
    .from(schema.tjReviews)
    .where(and(eq(schema.tjReviews.kind, kind), eq(schema.tjReviews.scope, scope), eq(schema.tjReviews.periodStart, periodStart)))
    .limit(1);
  return row ?? null;
}

/** Validates a period start: a Monday (weekly) or the 1st (monthly), and not a future period. */
async function checkPeriod(kind: ReviewKind, periodStart: string, now?: Date) {
  if (!isPeriodStart(kind, periodStart)) {
    throw new JournalError(kind === "weekly" ? "A weekly review starts on a Monday." : "A monthly review starts on the 1st of the month.", "periodStart");
  }
  const { today } = await journalToday(now);
  const period = reviewPeriod(kind, periodStart);
  if (periodState(period, today).status === "future") throw new JournalError("That period has not started yet.", "periodStart");
  return period;
}

function cleanReflection(kind: ReviewKind, reflection: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key] of sectionsFor(kind)) {
    const v = reflection[key];
    if (typeof v === "string" && v.length) out[key] = v;
  }
  return out;
}

/** The review for a period, created empty if missing. Idempotent on (kind, scope, period_start). */
export async function ensureReview(kind: ReviewKind, scope: ReviewScope, periodStart: string, now?: Date): Promise<{ row: ReviewRow; created: boolean }> {
  const period = await checkPeriod(kind, periodStart, now);
  const inserted = await db()
    .insert(schema.tjReviews)
    .values({
      kind,
      scope,
      periodStart: period.start,
      periodEnd: period.end,
      slug: `${kind}-${scope}-${period.start}`,
      title: periodLabel(kind, period.start, period.end),
      reflection: {},
    })
    .onConflictDoNothing({ target: [schema.tjReviews.kind, schema.tjReviews.scope, schema.tjReviews.periodStart] })
    .returning();
  if (inserted[0]) return { row: inserted[0], created: true };
  const existing = await getReviewByPeriod(kind, scope, period.start);
  if (!existing) throw new JournalError("The review could not be created. Please try again.");
  return { row: existing, created: false };
}

/**
 * Saves the reflection (creating the review if needed). Only the kind's own
 * section keys are kept; text is stored exactly as written. A completed
 * review must be reopened before it can be edited.
 */
export async function upsertReflection(
  input: { kind: ReviewKind; scope: ReviewScope; periodStart: string; reflection: Record<string, string> },
  now?: Date,
): Promise<{ row: ReviewRow; created: boolean }> {
  const { row, created } = await ensureReview(input.kind, input.scope, input.periodStart, now);
  if (row.completedAt) throw new JournalError("This review is marked complete. Reopen it to edit the reflection.");
  const reflection = cleanReflection(input.kind, input.reflection);
  const [updated] = await db()
    .update(schema.tjReviews)
    .set({ reflection, updatedAt: new Date() })
    .where(eq(schema.tjReviews.id, row.id))
    .returning();
  return { row: updated, created };
}

/** Completion is server-enforced: only once the period's last day is before today. */
export async function markComplete(id: string, now: Date = new Date()): Promise<ReviewRow> {
  const row = await getReview(id);
  if (!row) throw new JournalError("That review no longer exists.");
  const { today } = await journalToday(now);
  const state = periodState({ start: row.periodStart, end: row.periodEnd }, today);
  if (!state.canComplete) {
    throw new JournalError(`This period ends on ${row.periodEnd}. A review can be marked complete only after its period has ended.`);
  }
  if (row.completedAt) return row;
  const [updated] = await db().update(schema.tjReviews).set({ completedAt: now }).where(eq(schema.tjReviews.id, id)).returning();
  return updated;
}

export async function reopenReview(id: string): Promise<ReviewRow> {
  const [updated] = await db().update(schema.tjReviews).set({ completedAt: null }).where(eq(schema.tjReviews.id, id)).returning();
  if (!updated) throw new JournalError("That review no longer exists.");
  return updated;
}

export async function deleteReview(id: string): Promise<ReviewRow> {
  const [row] = await db().delete(schema.tjReviews).where(eq(schema.tjReviews.id, id)).returning();
  if (!row) throw new JournalError("That review no longer exists.");
  return row;
}

/* -------------------------------- Report -------------------------------- */

export type ReviewReportData = {
  report: ReviewReport;
  timeZone: string;
  reportingCurrency: string;
  generatedAt: string;
};

/** Trade facts for a scope and date range, with the execution/discipline ratings the facts query does not carry. */
async function loadReviewTrades(scope: ReviewScope, from: string, to: string): Promise<ReviewTrade[]> {
  const assetClass: AssetClass | undefined = scope === "combined" ? undefined : scope;
  const facts = await loadTradeFacts({ assetClass, from, to });
  if (!facts.length) return [];
  const ratings = await db()
    .select({ id: schema.tjTrades.id, executionRating: schema.tjTrades.executionRating, disciplineRating: schema.tjTrades.disciplineRating })
    .from(schema.tjTrades)
    .where(
      and(
        isNull(schema.tjTrades.deletedAt),
        inArray(
          schema.tjTrades.id,
          facts.map((f) => f.id),
        ),
      ),
    );
  const byId = new Map(ratings.map((r) => [r.id, r]));
  return facts.map((f) => ({ ...f, executionRating: byId.get(f.id)?.executionRating ?? null, disciplineRating: byId.get(f.id)?.disciplineRating ?? null }));
}

export async function getReviewReport(kind: ReviewKind, scope: ReviewScope, periodStart: string, now: Date = new Date()): Promise<ReviewReportData> {
  const settings = await loadJournalSettings();
  const today = todayKey(now, settings.timeZone);
  const period = reviewPeriod(kind, periodStart);
  // Weekly: include the previous week so mistakes repeated in consecutive weeks are found.
  const from = kind === "weekly" ? shiftPeriod("weekly", period.start, -1).start : period.start;
  const to = period.end < today ? period.end : today;
  const [trades, rateRows] = await Promise.all([
    from <= to ? loadReviewTrades(scope, from, to) : Promise.resolve([]),
    scope === "combined" ? db().select().from(schema.tjFxRates) : Promise.resolve([]),
  ]);
  const report = reviewReport(trades, kind, scope, period.start, {
    today,
    now,
    breakevenR: settings.breakevenR,
    breakevenAmount: settings.breakevenAmount,
    sessions: settings.sessions,
    reportingCurrency: settings.reportingCurrency,
    fxRates: rateRows.map((r) => ({ from: r.fromCurrency, to: r.toCurrency, rate: r.rate, asOf: r.asOf })),
  });
  return { report, timeZone: settings.timeZone, reportingCurrency: settings.reportingCurrency, generatedAt: now.toISOString() };
}

/* ------------------------------- Timeline ------------------------------- */

export type TimelineEntry = {
  kind: ReviewKind;
  scope: ReviewScope;
  periodStart: string;
  periodEnd: string;
  label: string;
  /** not_started: no review yet (shown for recent periods only). */
  state: "complete" | "provisional" | "in_progress" | "not_started";
  periodStatus: PeriodStatus;
  review: ReviewSummary | null;
};

/**
 * Stored reviews plus the recent periods that have none yet (the last
 * `recent` periods up to the current one), newest first.
 */
export async function getReviewTimeline(kind: ReviewKind, scope: ReviewScope, now: Date = new Date(), recent = kind === "weekly" ? 8 : 6): Promise<{ today: string; entries: TimelineEntry[] }> {
  const [{ today }, reviews] = await Promise.all([journalToday(now), listReviews({ kind, scope })]);
  const byStart = new Map(reviews.map((r) => [r.periodStart, r]));
  const starts = new Set(reviews.map((r) => r.periodStart));
  let p = reviewPeriod(kind, today);
  for (let i = 0; i < recent; i += 1, p = shiftPeriod(kind, p.start, -1)) starts.add(p.start);
  const entries = [...starts]
    .sort((a, b) => b.localeCompare(a))
    .map((start): TimelineEntry => {
      const review = byStart.get(start) ?? null;
      const period = review ? { start: review.periodStart, end: review.periodEnd } : reviewPeriod(kind, start);
      const status = periodState(period, today).status;
      const state: TimelineEntry["state"] = review?.completedAt ? "complete" : !review ? "not_started" : status === "provisional" ? "provisional" : "in_progress";
      return { kind, scope, periodStart: period.start, periodEnd: period.end, label: periodLabel(kind, period.start, period.end), state, periodStatus: status, review };
    });
  return { today, entries };
}

export async function getDefaultPeriod(kind: ReviewKind, now: Date = new Date()) {
  const { today } = await journalToday(now);
  return { today, period: defaultReviewPeriod(kind, today) };
}
