"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireOwner } from "@/lib/auth/dal";
import { ASSET_CLASSES, PLAN_FOLLOWED } from "../constants";
import { isDateKey } from "../reports";
import { type ActionResult, failure, invalidateJournal, logJournal } from "../server/common";

/**
 * The daily journal is never public — every entry is stored with
 * publication "private" regardless of what BreezeSK's old publication
 * states meant. publishedAt is left alone (always null going forward).
 */
const dailyInput = z.object({
  assetClass: z.enum(ASSET_CLASSES),
  journalDate: z.string().refine(isDateKey, "Enter a real date."),
  marketOutlook: z.string().trim().max(5000).default(""),
  preMarketPlan: z.string().trim().max(5000).default(""),
  htfBias: z.string().trim().max(2000).default(""),
  keyLevels: z.string().trim().max(2000).default(""),
  liquidityObjectives: z.string().trim().max(2000).default(""),
  expectedSetups: z.string().trim().max(2000).default(""),
  ruleCompliance: z.enum(PLAN_FOLLOWED).nullable().default(null),
  psychology: z.string().trim().max(5000).default(""),
  mistakes: z.string().trim().max(5000).default(""),
  lessons: z.string().trim().max(5000).default(""),
  reflection: z.string().trim().max(5000).default(""),
  media: z.array(z.uuid()).max(30).default([]),
});

export async function saveDailyJournalAction(input: z.input<typeof dailyInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = dailyInput.parse(input);

    const [existing] = await db()
      .select({ id: schema.tjDailyJournals.id })
      .from(schema.tjDailyJournals)
      .where(and(eq(schema.tjDailyJournals.assetClass, data.assetClass), eq(schema.tjDailyJournals.journalDate, data.journalDate)))
      .limit(1);

    const values = { ...data, publication: "private" as const };
    const [row] = await db()
      .insert(schema.tjDailyJournals)
      .values(values)
      .onConflictDoUpdate({
        target: [schema.tjDailyJournals.assetClass, schema.tjDailyJournals.journalDate],
        set: values,
      })
      .returning({ id: schema.tjDailyJournals.id });

    invalidateJournal();
    await logJournal(user.id, `${existing ? "Edited" : "Created"} the ${data.assetClass} daily journal for ${data.journalDate}`, "daily_journal", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteDailyJournalAction(id: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = z.uuid().parse(id);
    const [row] = await db().delete(schema.tjDailyJournals).where(eq(schema.tjDailyJournals.id, parsedId)).returning();
    if (!row) return { ok: false, error: "That journal entry no longer exists." };
    invalidateJournal();
    await logJournal(user.id, `Deleted the ${row.assetClass} daily journal for ${row.journalDate}`, "daily_journal", id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
