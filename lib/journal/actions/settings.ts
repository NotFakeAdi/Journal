"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireOwner } from "@/lib/auth/dal";
import { journalSettingsSchema, type JournalSettings } from "../settings-schema";
import { type ActionResult, failure, invalidateJournal, loadJournalSettings, logJournal, saveJournalSettings } from "../server/common";

export async function saveSettingsAction(input: z.input<typeof journalSettingsSchema>): Promise<ActionResult<JournalSettings>> {
  try {
    const { user } = await requireOwner();
    const data = await saveJournalSettings(input);
    invalidateJournal();
    await logJournal(user.id, "Edited journal settings", "journal_settings");
    return { ok: true, data };
  } catch (err) {
    return failure(err);
  }
}

export async function getSettingsAction(): Promise<JournalSettings> {
  await requireOwner();
  return loadJournalSettings();
}

/* ------------------------------- FX rates -------------------------------- */

const fxRateInput = z.object({
  fromCurrency: z.string().trim().toUpperCase().length(3),
  toCurrency: z.string().trim().toUpperCase().length(3),
  rate: z.number().positive(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  note: z.string().trim().max(300).default(""),
});

export async function addFxRateAction(input: z.input<typeof fxRateInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = fxRateInput.parse(input);
    if (data.fromCurrency === data.toCurrency) return { ok: false, error: "Pick two different currencies." };
    const [row] = await db()
      .insert(schema.tjFxRates)
      .values(data)
      .onConflictDoUpdate({ target: [schema.tjFxRates.fromCurrency, schema.tjFxRates.toCurrency, schema.tjFxRates.asOf], set: { rate: data.rate, note: data.note } })
      .returning({ id: schema.tjFxRates.id });
    invalidateJournal();
    await logJournal(user.id, `Set ${data.fromCurrency}→${data.toCurrency} = ${data.rate} as of ${data.asOf}`, "fx_rate", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteFxRateAction(id: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = z.uuid().parse(id);
    const [row] = await db().delete(schema.tjFxRates).where(eq(schema.tjFxRates.id, parsedId)).returning();
    if (!row) return { ok: false, error: "That rate no longer exists." };
    invalidateJournal();
    await logJournal(user.id, `Removed the ${row.fromCurrency}→${row.toCurrency} rate as of ${row.asOf}`, "fx_rate", id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function listFxRatesAction(): Promise<(typeof schema.tjFxRates.$inferSelect)[]> {
  await requireOwner();
  return db().select().from(schema.tjFxRates).orderBy(schema.tjFxRates.fromCurrency, schema.tjFxRates.toCurrency, schema.tjFxRates.asOf);
}
