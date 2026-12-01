"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { rulesSchema } from "../calc/rules";
import { ASSET_CLASSES } from "../constants";
import * as templates from "../server/rule-templates";
import { failure, invalidateJournal, logJournal, type ActionResult } from "../server/common";

/**
 * Server Actions for /rules (reusable rule templates).
 */

const id = z.uuid();

const templateInput = z.object({
  firmId: z.uuid().nullable().default(null),
  name: z.string().trim().min(1, "Give the template a name.").max(120, "Keep the name under 120 characters."),
  assetClass: z.enum(ASSET_CLASSES).nullable().default(null),
  phaseName: z.string().trim().max(80).default(""),
  rules: rulesSchema,
  notes: z.string().trim().max(2000).default(""),
  active: z.boolean().default(true),
});

export async function createRuleTemplateAction(input: z.input<typeof templateInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = templateInput.parse(input);
    const row = await templates.createRuleTemplate(data);
    invalidateJournal();
    await logJournal(user.id, `Added rule template "${row.name}"`, "tj_rule_template", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateRuleTemplateAction(templateId: string, input: z.input<typeof templateInput>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const data = templateInput.parse(input);
    const row = await templates.updateRuleTemplate(id.parse(templateId), data);
    invalidateJournal();
    await logJournal(
      user.id,
      `Edited rule template "${row.name}" (existing phases built from it are unaffected)`,
      "tj_rule_template",
      row.id,
    );
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function setRuleTemplateActiveAction(templateId: string, active: boolean): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await templates.setRuleTemplateActive(id.parse(templateId), active);
    invalidateJournal();
    await logJournal(user.id, `${active ? "Reactivated" : "Deactivated"} rule template "${row.name}"`, "tj_rule_template", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteRuleTemplateAction(templateId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const { name } = await templates.deleteRuleTemplate(id.parse(templateId));
    invalidateJournal();
    await logJournal(user.id, `Deleted rule template "${name}"`, "tj_rule_template", null);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
