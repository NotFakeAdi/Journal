"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { TRANSACTION_KINDS } from "../constants";
import * as txns from "../server/transactions";
import { failure, invalidateJournal, logJournal, type ActionResult } from "../server/common";

/**
 * Server Actions for /transactions (purchases & payouts).
 */

const id = z.uuid();

const transactionInput = z.object({
  firmId: z.uuid().nullable().default(null),
  accountId: z.uuid().nullable().default(null),
  phaseId: z.uuid().nullable().default(null),
  kind: z.enum(TRANSACTION_KINDS),
  amount: z.number().positive("Enter an amount greater than zero."),
  currency: z.string().trim().toUpperCase().length(3, "Use a 3-letter currency code."),
  occurredOn: z.string().trim().length(10, "Pick a date."),
  payoutSplitPct: z.number().min(0).max(100).nullable().default(null),
  receiptId: z.uuid().nullable().default(null),
  notes: z.string().trim().max(1000).default(""),
});

export async function createTransactionAction(input: z.input<typeof transactionInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { user } = await requireOwner();
    const data = transactionInput.parse(input);
    const row = await txns.createTransaction(data);
    invalidateJournal();
    await logJournal(user.id, `Recorded a ${data.kind.replace(/_/g, " ")} of ${data.amount} ${data.currency}`, "tj_transaction", row.id);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateTransactionAction(transactionId: string, input: z.input<typeof transactionInput>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const data = transactionInput.parse(input);
    const row = await txns.updateTransaction(id.parse(transactionId), data);
    invalidateJournal();
    await logJournal(user.id, `Edited a ${data.kind.replace(/_/g, " ")} of ${data.amount} ${data.currency}`, "tj_transaction", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteTransactionAction(transactionId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsed = id.parse(transactionId);
    await txns.deleteTransaction(parsed);
    invalidateJournal();
    await logJournal(user.id, "Deleted a transaction", "tj_transaction", null);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
