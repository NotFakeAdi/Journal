import "server-only";
import { and, eq, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";
import { parseRules, type PhaseRules } from "../calc/rules";
import { JournalError } from "./common";

/**
 * Reusable rule sets (Account Rules). A phase copies a template's rules as a
 * one-time snapshot when it is created — nothing here is ever referenced
 * back from a phase, so editing or deleting a template never changes a
 * phase that was built from it earlier.
 */

export type RuleTemplateInput = {
  firmId: string | null;
  name: string;
  assetClass: AssetClass | null;
  phaseName: string;
  rules: PhaseRules;
  notes: string;
  active: boolean;
};

export type RuleTemplateRow = {
  id: string;
  firmId: string | null;
  firmName: string | null;
  name: string;
  assetClass: AssetClass | null;
  phaseName: string;
  rules: PhaseRules;
  notes: string;
  active: boolean;
  createdAt: string;
};

export async function listRuleTemplates(filter: { firmId?: string; assetClass?: AssetClass } = {}): Promise<RuleTemplateRow[]> {
  const where: SQL[] = [];
  if (filter.firmId) where.push(eq(schema.tjRuleTemplates.firmId, filter.firmId));
  if (filter.assetClass) where.push(eq(schema.tjRuleTemplates.assetClass, filter.assetClass));
  const rows = await db()
    .select({
      id: schema.tjRuleTemplates.id,
      firmId: schema.tjRuleTemplates.firmId,
      firmName: schema.tjPropFirms.name,
      name: schema.tjRuleTemplates.name,
      assetClass: schema.tjRuleTemplates.assetClass,
      phaseName: schema.tjRuleTemplates.phaseName,
      rules: schema.tjRuleTemplates.rules,
      notes: schema.tjRuleTemplates.notes,
      active: schema.tjRuleTemplates.active,
      createdAt: schema.tjRuleTemplates.createdAt,
    })
    .from(schema.tjRuleTemplates)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjRuleTemplates.firmId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(schema.tjRuleTemplates.name);
  return rows.map((r) => ({ ...r, rules: parseRules(r.rules), createdAt: r.createdAt.toISOString() }));
}

export async function getRuleTemplate(id: string): Promise<RuleTemplateRow | null> {
  const [row] = await db()
    .select({
      id: schema.tjRuleTemplates.id,
      firmId: schema.tjRuleTemplates.firmId,
      firmName: schema.tjPropFirms.name,
      name: schema.tjRuleTemplates.name,
      assetClass: schema.tjRuleTemplates.assetClass,
      phaseName: schema.tjRuleTemplates.phaseName,
      rules: schema.tjRuleTemplates.rules,
      notes: schema.tjRuleTemplates.notes,
      active: schema.tjRuleTemplates.active,
      createdAt: schema.tjRuleTemplates.createdAt,
    })
    .from(schema.tjRuleTemplates)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjRuleTemplates.firmId))
    .where(eq(schema.tjRuleTemplates.id, id))
    .limit(1);
  return row ? { ...row, rules: parseRules(row.rules), createdAt: row.createdAt.toISOString() } : null;
}

export async function createRuleTemplate(input: RuleTemplateInput): Promise<{ id: string; name: string }> {
  const [row] = await db()
    .insert(schema.tjRuleTemplates)
    .values({
      firmId: input.firmId,
      name: input.name,
      assetClass: input.assetClass,
      phaseName: input.phaseName,
      rules: input.rules,
      notes: input.notes,
      active: input.active,
    })
    .returning({ id: schema.tjRuleTemplates.id, name: schema.tjRuleTemplates.name });
  return row;
}

export async function updateRuleTemplate(id: string, input: RuleTemplateInput): Promise<{ id: string; name: string }> {
  const [row] = await db()
    .update(schema.tjRuleTemplates)
    .set({
      firmId: input.firmId,
      name: input.name,
      assetClass: input.assetClass,
      phaseName: input.phaseName,
      rules: input.rules,
      notes: input.notes,
      active: input.active,
    })
    .where(eq(schema.tjRuleTemplates.id, id))
    .returning({ id: schema.tjRuleTemplates.id, name: schema.tjRuleTemplates.name });
  if (!row) throw new JournalError("That rule template no longer exists.");
  return row;
}

export async function setRuleTemplateActive(id: string, active: boolean): Promise<{ id: string; name: string }> {
  const [row] = await db()
    .update(schema.tjRuleTemplates)
    .set({ active })
    .where(eq(schema.tjRuleTemplates.id, id))
    .returning({ id: schema.tjRuleTemplates.id, name: schema.tjRuleTemplates.name });
  if (!row) throw new JournalError("That rule template no longer exists.");
  return row;
}

/** Always safe: a phase keeps its own copy of the rules, never a reference back to the template. */
export async function deleteRuleTemplate(id: string): Promise<{ name: string }> {
  const [row] = await db().delete(schema.tjRuleTemplates).where(eq(schema.tjRuleTemplates.id, id)).returning({ name: schema.tjRuleTemplates.name });
  if (!row) throw new JournalError("That rule template no longer exists.");
  return row;
}
