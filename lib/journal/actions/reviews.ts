"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { REVIEW_KINDS, REVIEW_SCOPES } from "../constants";
import { isDateKey, reviewPeriod } from "../reports";
import { type ActionResult, failure, invalidateJournal, logJournal } from "../server/common";
import { deleteReview, ensureReview, markComplete, reopenReview, upsertReflection } from "../server/reviews";

const dateKey = z.string().refine(isDateKey, "Pick a valid date.");
const kind = z.enum(REVIEW_KINDS);
const scope = z.enum(REVIEW_SCOPES);

const openInput = z.object({ kind, scope, date: dateKey });

/** Opens the review for the period containing `date`, creating it (empty) if needed. */
export async function openReviewAction(input: z.input<typeof openInput>): Promise<ActionResult<{ id: string; created: boolean }>> {
  try {
    const { user } = await requireOwner();
    const data = openInput.parse(input);
    const period = reviewPeriod(data.kind, data.date);
    const { row, created } = await ensureReview(data.kind, data.scope, period.start);
    if (created) {
      invalidateJournal();
      await logJournal(user.id, `Started the ${data.scope} ${data.kind} review for ${row.title}`, "review", row.id);
    }
    return { ok: true, data: { id: row.id, created } };
  } catch (err) {
    return failure(err);
  }
}

const reflectionInput = z.object({
  kind,
  scope,
  periodStart: dateKey,
  reflection: z.record(z.string().max(64), z.string().max(20_000, "A section can hold up to 20,000 characters.")),
});

export async function saveReflectionAction(input: z.input<typeof reflectionInput>): Promise<ActionResult<{ id: string; savedAt: string }>> {
  try {
    const { user } = await requireOwner();
    const data = reflectionInput.parse(input);
    const { row, created } = await upsertReflection(data);
    invalidateJournal();
    await logJournal(user.id, `${created ? "Started" : "Edited"} the ${data.scope} ${data.kind} review for ${row.title}`, "review", row.id);
    return { ok: true, data: { id: row.id, savedAt: row.updatedAt.toISOString() } };
  } catch (err) {
    return failure(err);
  }
}

export async function markReviewCompleteAction(id: string): Promise<ActionResult<{ completedAt: string }>> {
  try {
    const { user } = await requireOwner();
    const row = await markComplete(z.uuid().parse(id));
    invalidateJournal();
    await logJournal(user.id, `Marked the ${row.scope} ${row.kind} review for ${row.title} complete`, "review", row.id);
    return { ok: true, data: { completedAt: (row.completedAt as Date).toISOString() } };
  } catch (err) {
    return failure(err);
  }
}

export async function reopenReviewAction(id: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await reopenReview(z.uuid().parse(id));
    invalidateJournal();
    await logJournal(user.id, `Reopened the ${row.scope} ${row.kind} review for ${row.title}`, "review", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteReviewAction(id: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await deleteReview(z.uuid().parse(id));
    invalidateJournal();
    await logJournal(user.id, `Deleted the ${row.scope} ${row.kind} review for ${row.title}`, "review", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
