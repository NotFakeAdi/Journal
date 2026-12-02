"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { ASSET_CLASSES, STRATEGY_KINDS } from "../constants";
import { JournalError, type ActionResult } from "../server/common";
import { failure, invalidateJournal, logJournal } from "../server/common";
import * as strategies from "../server/strategies";

/** Names are unique per kind (strategy/setup); slugs would otherwise silently dedupe to "name-2". */
async function assertNameAvailable(kind: string, name: string, excludeId?: string) {
  const rows = await strategies.listStrategies(kind as "strategy" | "setup");
  const clash = rows.find((r) => r.id !== excludeId && r.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (clash) throw new JournalError(`"${name.trim()}" already exists.`, "name");
}

const id = z.uuid();

const strategyInputSchema = z.object({
  kind: z.enum(STRATEGY_KINDS),
  name: z.string().trim().min(1, "Give it a name.").max(80),
  description: z.string().trim().max(1000).default(""),
  assetClasses: z.array(z.enum(ASSET_CLASSES)).min(1, "Choose at least one asset class.").default([...ASSET_CLASSES]),
  entryRules: z.string().trim().max(4000).default(""),
  checklist: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  timeframe: z.string().trim().max(10).default(""),
  session: z.string().trim().max(20).default(""),
  referenceMedia: z.array(z.uuid()).max(30).default([]),
  notes: z.string().trim().max(2000).default(""),
  active: z.boolean().default(true),
});

export async function createStrategyAction(input: z.input<typeof strategyInputSchema>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const parsed = strategyInputSchema.parse(input);
    await assertNameAvailable(parsed.kind, parsed.name);
    const row = await strategies.createStrategy(parsed);
    invalidateJournal();
    await logJournal(user.id, `Created ${row.kind} “${row.name}”`, "strategy", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateStrategyAction(strategyId: string, input: z.input<typeof strategyInputSchema>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(strategyId);
    const parsed = strategyInputSchema.parse(input);
    await assertNameAvailable(parsed.kind, parsed.name, parsedId);
    const row = await strategies.updateStrategy(parsedId, parsed);
    invalidateJournal();
    await logJournal(user.id, `Edited ${row.kind} “${row.name}”`, "strategy", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function setStrategyActiveAction(strategyId: string, active: boolean): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(strategyId);
    await strategies.setStrategyActive(parsedId, active);
    invalidateJournal();
    await logJournal(user.id, active ? "Reactivated strategy" : "Deactivated strategy", "strategy", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteStrategyAction(strategyId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(strategyId);
    await strategies.deleteStrategy(parsedId);
    invalidateJournal();
    await logJournal(user.id, "Deleted strategy", "strategy", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function addCommonIctSmcSetupsAction(): Promise<ActionResult<{ added: number; skipped: string[] }>> {
  try {
    const { user } = await requireOwner();
    const result = await strategies.addCommonIctSmcSetups();
    if (result.added) {
      invalidateJournal();
      await logJournal(user.id, `Added ${result.added} common ICT/SMC setup${result.added === 1 ? "" : "s"}`, "strategy");
    }
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}
