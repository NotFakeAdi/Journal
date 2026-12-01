"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import * as firms from "../server/firms";
import { failure, invalidateJournal, logJournal, type ActionResult } from "../server/common";

/**
 * Server Actions for /prop-firms.
 */

const id = z.uuid();

const firmInput = z.object({
  name: z.string().trim().min(1, "Give the firm a name.").max(120, "Keep the name under 120 characters."),
  website: z.string().trim().max(300).default(""),
  logoId: z.uuid().nullable().default(null),
  description: z.string().trim().max(2000).default(""),
  notes: z.string().trim().max(2000).default(""),
  active: z.boolean().default(true),
});

export async function createFirmAction(input: z.input<typeof firmInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = firmInput.parse(input);
    const row = await firms.createFirm(data);
    invalidateJournal();
    await logJournal(user.id, `Added prop firm "${row.name}"`, "tj_prop_firm", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateFirmAction(firmId: string, input: z.input<typeof firmInput>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const data = firmInput.parse(input);
    const row = await firms.updateFirm(id.parse(firmId), data);
    invalidateJournal();
    await logJournal(user.id, `Edited prop firm "${row.name}"`, "tj_prop_firm", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function setFirmActiveAction(firmId: string, active: boolean): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await firms.setFirmActive(id.parse(firmId), active);
    invalidateJournal();
    await logJournal(user.id, `${active ? "Reactivated" : "Deactivated"} prop firm "${row.name}"`, "tj_prop_firm", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteFirmAction(firmId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsed = id.parse(firmId);
    const { name } = await firms.deleteFirm(parsed);
    invalidateJournal();
    await logJournal(user.id, `Deleted prop firm "${name}"`, "tj_prop_firm", null);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
