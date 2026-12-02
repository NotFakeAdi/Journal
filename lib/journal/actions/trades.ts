"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import type { ActionResult } from "../server/common";
import { failure, invalidateJournal, logJournal } from "../server/common";
import * as trades from "../server/trades";
import { cryptoTradeInputSchema, forexTradeInputSchema, type CryptoTradeInput, type ForexTradeInput } from "../trade-input";

/**
 * Trade Server Actions: auth, zod validation, the write itself (which
 * recomputes every derived number server-side), cache invalidation and the
 * activity log.
 */

const id = z.uuid();

export async function createForexTradeAction(input: z.input<typeof forexTradeInputSchema>): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const data: ForexTradeInput = forexTradeInputSchema.parse(input);
    const result = await trades.createForexTrade(data);
    invalidateJournal();
    await logJournal(user.id, `Created forex trade “${result.slug}”`, "trade", result.id);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

export async function updateForexTradeAction(tradeId: string, input: z.input<typeof forexTradeInputSchema>): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tradeId);
    const data: ForexTradeInput = forexTradeInputSchema.parse(input);
    const result = await trades.updateForexTrade(parsedId, data);
    invalidateJournal();
    await logJournal(user.id, `Edited forex trade “${result.slug}”`, "trade", result.id);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

export async function createCryptoTradeAction(input: z.input<typeof cryptoTradeInputSchema>): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const data: CryptoTradeInput = cryptoTradeInputSchema.parse(input);
    const result = await trades.createCryptoTrade(data);
    invalidateJournal();
    await logJournal(user.id, `Created crypto trade “${result.slug}”`, "trade", result.id);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

export async function updateCryptoTradeAction(tradeId: string, input: z.input<typeof cryptoTradeInputSchema>): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tradeId);
    const data: CryptoTradeInput = cryptoTradeInputSchema.parse(input);
    const result = await trades.updateCryptoTrade(parsedId, data);
    invalidateJournal();
    await logJournal(user.id, `Edited crypto trade “${result.slug}”`, "trade", result.id);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

export async function duplicateTradeAction(tradeId: string): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const { user } = await requireOwner();
    const result = await trades.duplicateTrade(id.parse(tradeId));
    invalidateJournal();
    await logJournal(user.id, `Duplicated trade as “${result.slug}”`, "trade", result.id);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

async function setPublication(tradeId: string, action: "publish" | "unpublish" | "archive" | "restore", verb: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tradeId);
    await trades.setTradePublication(parsedId, action);
    invalidateJournal();
    await logJournal(user.id, `${verb} trade`, "trade", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

// "use server" files may only export async functions (not arrow-function constants).
export async function publishTradeAction(tradeId: string): Promise<ActionResult> {
  return setPublication(tradeId, "publish", "Published");
}
export async function unpublishTradeAction(tradeId: string): Promise<ActionResult> {
  return setPublication(tradeId, "unpublish", "Unpublished");
}
export async function archiveTradeAction(tradeId: string): Promise<ActionResult> {
  return setPublication(tradeId, "archive", "Archived");
}
export async function restoreTradeAction(tradeId: string): Promise<ActionResult> {
  return setPublication(tradeId, "restore", "Restored");
}

export async function deleteTradeAction(tradeId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(tradeId);
    await trades.deleteTrade(parsedId);
    invalidateJournal();
    await logJournal(user.id, "Deleted trade", "trade", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Owner action on an instrument: re-save its OPEN trades with the instrument's
 * current contract size (one transaction). Closed trades are never changed.
 */
export async function recalculateOpenTradesForInstrumentAction(instrumentId: string): Promise<ActionResult<trades.RecalculateResult>> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(instrumentId);
    const result = await trades.recalculateOpenTradesForInstrument(parsedId);
    invalidateJournal();
    await logJournal(user.id, `Recalculated ${result.changed} of ${result.openTrades} open ${result.symbol} trade(s) with contract size ${result.contractSize}`, "instrument", parsedId);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}
