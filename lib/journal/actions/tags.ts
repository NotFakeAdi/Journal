"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { JournalError, type ActionResult } from "../server/common";
import { failure, invalidateJournal, logJournal } from "../server/common";
import * as tags from "../server/tags";

const id = z.uuid();

const mistakeTagInputSchema = z.object({
  name: z.string().trim().min(1, "Give the mistake a name.").max(80),
  description: z.string().trim().max(500).default(""),
  active: z.boolean().default(true),
});

/** Names are unique among mistake tags; the slug would otherwise silently dedupe to "name-2". */
async function assertNameAvailable(name: string, excludeId?: string) {
  const rows = await tags.listMistakeTags();
  const clash = rows.find((r) => r.id !== excludeId && r.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (clash) throw new JournalError(`"${name.trim()}" already exists.`, "name");
}

export async function createMistakeTagAction(input: z.input<typeof mistakeTagInputSchema>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const parsed = mistakeTagInputSchema.parse(input);
    await assertNameAvailable(parsed.name);
    const row = await tags.createMistakeTag(parsed);
    invalidateJournal();
    await logJournal(user.id, `Created mistake tag “${row.name}”`, "tag", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateMistakeTagAction(tagId: string, input: z.input<typeof mistakeTagInputSchema>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tagId);
    const parsed = mistakeTagInputSchema.parse(input);
    await assertNameAvailable(parsed.name, parsedId);
    const row = await tags.updateMistakeTag(parsedId, parsed);
    invalidateJournal();
    await logJournal(user.id, `Edited mistake tag “${row.name}”`, "tag", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteMistakeTagAction(tagId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tagId);
    await tags.deleteMistakeTag(parsedId);
    invalidateJournal();
    await logJournal(user.id, "Deleted mistake tag", "tag", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
