"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { ASSET_CLASSES, STRATEGY_KINDS } from "../constants";
import type { ActionResult } from "../server/common";
import { failure, invalidateJournal, logJournal } from "../server/common";
import * as strategies from "../server/strategies";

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
    const row = await strategies.createStrategy(strategyInputSchema.parse(input));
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
    const row = await strategies.updateStrategy(id.parse(strategyId), strategyInputSchema.parse(input));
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
