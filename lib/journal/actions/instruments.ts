"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { CONTRACT_TYPES, CRYPTO_MARKET_TYPES, QUANTITY_UNITS } from "../constants";
import type { ActionResult } from "../server/common";
import { failure, invalidateJournal, logJournal } from "../server/common";
import * as instruments from "../server/instruments";

const id = z.uuid();

const forexInstrumentSchema = z.object({
  contractSize: z.number().positive(),
  pipSize: z.number().positive(),
  tickSize: z.number().positive().nullable().optional(),
  pricePrecision: z.number().int().min(0).max(10),
  quantityPrecision: z.number().int().min(0).max(10),
  minQuantity: z.number().positive().nullable().optional(),
  commissionPerLot: z.number().min(0).nullable().optional(),
  notes: z.string().trim().max(2000).default(""),
  active: z.boolean().default(true),
});

const cryptoInstrumentSchema = z.object({
  symbol: z.string().trim().min(1, "Give the instrument a symbol.").max(30),
  displayName: z.string().trim().max(80).default(""),
  baseAsset: z.string().trim().min(1, "Enter the base asset.").max(20),
  quoteCurrency: z.string().trim().min(1, "Enter the quote currency.").max(20),
  marketType: z.enum(CRYPTO_MARKET_TYPES),
  contractType: z.enum(CONTRACT_TYPES).default("linear"),
  settlementCurrency: z.string().trim().min(1, "Enter the settlement currency.").max(20),
  contractSize: z.number().positive(),
  tickSize: z.number().positive().nullable().optional(),
  pricePrecision: z.number().int().min(0).max(10).default(5),
  quantityPrecision: z.number().int().min(0).max(10).default(2),
  minQuantity: z.number().positive().nullable().optional(),
  quantityUnit: z.enum(QUANTITY_UNITS).default("coins"),
  makerFeeRate: z.number().min(0).max(1).nullable().optional(),
  takerFeeRate: z.number().min(0).max(1).nullable().optional(),
  marginRate: z.number().min(0).max(1).nullable().optional(),
  notes: z.string().trim().max(2000).default(""),
  active: z.boolean().default(true),
});

export async function ensureEurUsdInstrumentAction(): Promise<ActionResult<{ id: string }>> {
  try {
    await requireOwner();
    const row = await instruments.ensureEurUsdInstrument();
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateForexInstrumentAction(instrumentId: string, input: z.input<typeof forexInstrumentSchema>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await instruments.updateForexInstrument(id.parse(instrumentId), forexInstrumentSchema.parse(input));
    invalidateJournal();
    await logJournal(user.id, `Edited the EURUSD instrument spec`, "instrument", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function createCryptoInstrumentAction(
  input: z.input<typeof cryptoInstrumentSchema>,
): Promise<ActionResult<Awaited<ReturnType<typeof instruments.createCryptoInstrument>>>> {
  try {
    const { user } = await requireOwner();
    const row = await instruments.createCryptoInstrument(cryptoInstrumentSchema.parse(input));
    invalidateJournal();
    await logJournal(user.id, `Added crypto instrument “${row.symbol}”`, "instrument", row.id);
    return { ok: true, data: row };
  } catch (err) {
    return failure(err);
  }
}

export async function updateCryptoInstrumentAction(instrumentId: string, input: z.input<typeof cryptoInstrumentSchema>): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const row = await instruments.updateCryptoInstrument(id.parse(instrumentId), cryptoInstrumentSchema.parse(input));
    invalidateJournal();
    await logJournal(user.id, `Edited crypto instrument “${row.symbol}”`, "instrument", row.id);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function setCryptoInstrumentActiveAction(instrumentId: string, active: boolean): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(instrumentId);
    await instruments.setCryptoInstrumentActive(parsedId, active);
    invalidateJournal();
    await logJournal(user.id, active ? "Reactivated crypto instrument" : "Deactivated crypto instrument", "instrument", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteCryptoInstrumentAction(instrumentId: string): Promise<ActionResult> {
  try {
    const { user } = await requireOwner();
    const parsedId = id.parse(instrumentId);
    await instruments.deleteCryptoInstrument(parsedId);
    invalidateJournal();
    await logJournal(user.id, "Deleted crypto instrument", "instrument", parsedId);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
