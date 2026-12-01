"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { accountCreateSchema, accountUpdateSchema } from "../account-input";
import { rulesSchema } from "../calc/rules";
import { ACCOUNT_STATUSES, PHASE_KINDS, VISIBILITIES, VISIBILITY_LABELS, type AccountStatus, type Visibility } from "../constants";
import * as accounts from "../server/accounts";
import { failure, invalidateJournal, logJournal, type ActionResult } from "../server/common";

/**
 * Server Actions for /accounts and the account
 * dashboard. Every mutation re-validates with the same schemas the forms
 * use and refreshes the journal cache + activity log.
 */

const id = z.uuid();

export async function createAccountAction(input: z.input<typeof accountCreateSchema>): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const data = accountCreateSchema.parse(input);
    const row = await accounts.createAccountWithPhases(data);
    invalidateJournal();
    await logJournal(user.id, `Added trading account "${data.nickname}" (${data.phases.length} phase${data.phases.length === 1 ? "" : "s"})`, "tj_account", row.id);
    return { ok: true, data: row };
  } catch (err) {
    return failure(err);
  }
}

export async function updateAccountAction(accountId: string, input: z.input<typeof accountUpdateSchema>): Promise<ActionResult<{ slug: string }>> {
  try {
    const { user } = await requireOwner();
    const data = accountUpdateSchema.parse(input);
    const row = await accounts.updateAccount(id.parse(accountId), data);
    invalidateJournal();
    await logJournal(user.id, `Edited trading account "${data.nickname}"`, "tj_account", row.id);
    return { ok: true, data: { slug: row.slug } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateAccountStatusAction(accountId: string, status: AccountStatus): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedStatus = z.enum(ACCOUNT_STATUSES).parse(status);
    await accounts.updateAccountStatus(id.parse(accountId), parsedStatus);
    invalidateJournal();
    await logJournal(user.id, `Set account status to "${parsedStatus}"`, "tj_account", accountId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function updateAccountVisibilityAction(accountId: string, visibility: Visibility): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsed = z.enum(VISIBILITIES).parse(visibility);
    await accounts.updateAccountVisibility(id.parse(accountId), parsed);
    invalidateJournal();
    await logJournal(user.id, `Set account visibility to "${VISIBILITY_LABELS[parsed]}"`, "tj_account", accountId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

const newPhaseInput = z.object({
  name: z.string().trim().min(1, "Give the phase a name.").max(80),
  kind: z.enum(PHASE_KINDS),
  ruleTemplateId: z.uuid().nullable().default(null),
  rules: rulesSchema,
});

const passPhaseInput = z.object({
  endedOn: z.string().trim().length(10, "Pick an end date."),
  endingBalance: z.number().finite(),
  nextStartingBalance: z.number().finite().nullable().default(null),
  newPhase: newPhaseInput.nullable().default(null),
});

export async function passPhaseAction(accountId: string, phaseId: string, input: z.input<typeof passPhaseInput>): Promise<ActionResult<{ nextActivated: boolean }>> {
  try {
    const { user } = await requireOwner();
    const data = passPhaseInput.parse(input);
    const result = await accounts.passPhase({ accountId: id.parse(accountId), phaseId: id.parse(phaseId), ...data });
    invalidateJournal();
    await logJournal(user.id, `Passed a phase (ending balance ${data.endingBalance})`, "tj_account_phase", phaseId);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

const failPhaseInput = z.object({
  endedOn: z.string().trim().length(10, "Pick an end date."),
  endingBalance: z.number().finite(),
});

export async function failPhaseAction(accountId: string, phaseId: string, input: z.input<typeof failPhaseInput>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const data = failPhaseInput.parse(input);
    await accounts.failPhase({ accountId: id.parse(accountId), phaseId: id.parse(phaseId), ...data });
    invalidateJournal();
    await logJournal(user.id, `Failed a phase (ending balance ${data.endingBalance})`, "tj_account_phase", phaseId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

const addPhaseInput = z.object({
  name: z.string().trim().min(1, "Give the phase a name.").max(80),
  kind: z.enum(PHASE_KINDS),
  ruleTemplateId: z.uuid().nullable().default(null),
  rules: rulesSchema,
  startingBalance: z.number().finite().nullable().default(null),
  activate: z.boolean().default(false),
});

export async function addPhaseAction(accountId: string, input: z.input<typeof addPhaseInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = addPhaseInput.parse(input);
    const row = await accounts.addPhase(id.parse(accountId), data);
    invalidateJournal();
    await logJournal(user.id, `Added phase "${data.name}"`, "tj_account_phase", row.id);
    return { ok: true, data: row };
  } catch (err) {
    return failure(err);
  }
}

export async function updatePhaseRulesAction(phaseId: string, rules: z.input<typeof rulesSchema>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const data = rulesSchema.parse(rules);
    await accounts.updatePhaseRules(id.parse(phaseId), data);
    invalidateJournal();
    await logJournal(user.id, "Edited a phase's rules (only this phase's snapshot changed)", "tj_account_phase", phaseId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

const snapshotInput = z.object({
  phaseId: z.uuid().nullable().default(null),
  takenAt: z.string().trim().min(1, "Pick a date and time."),
  balance: z.number().finite().nullable().default(null),
  equity: z.number().finite().nullable().default(null),
  note: z.string().trim().max(500).default(""),
});

export async function recordSnapshotAction(accountId: string, input: z.input<typeof snapshotInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = snapshotInput.parse(input);
    const takenAt = new Date(data.takenAt);
    if (Number.isNaN(takenAt.getTime())) throw new Error("Invalid date");
    const row = await accounts.recordSnapshot(id.parse(accountId), { ...data, takenAt });
    invalidateJournal();
    await logJournal(user.id, "Recorded a balance/equity reading", "tj_account_snapshot", row.id);
    return { ok: true, data: row };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteSnapshotAction(snapshotId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    await accounts.deleteSnapshot(id.parse(snapshotId));
    invalidateJournal();
    await logJournal(user.id, "Deleted a balance/equity reading", "tj_account_snapshot", null);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteAccountAction(accountId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsed = id.parse(accountId);
    const { nickname } = await accounts.deleteAccount(parsed);
    invalidateJournal();
    await logJournal(user.id, `Deleted trading account "${nickname}"`, "tj_account", null);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
