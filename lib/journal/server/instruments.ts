import "server-only";
import { and, asc, eq, ilike } from "drizzle-orm";
import { db, schema } from "@/db";
import { EURUSD_SPEC } from "../calc/forex";
import { JournalError } from "./common";

/**
 * Trading instruments. Forex is a single, never-added EURUSD row (created on
 * first load if missing); crypto instruments are full CRUD.
 */

export type ForexInstrumentInput = {
  contractSize: number;
  pipSize: number;
  tickSize?: number | null;
  pricePrecision: number;
  quantityPrecision: number;
  minQuantity?: number | null;
  commissionPerLot?: number | null;
  notes: string;
  active: boolean;
};

/** Creates the EURUSD row once if it doesn't exist yet, then returns it. */
export async function ensureEurUsdInstrument() {
  const [existing] = await db().select().from(schema.tjInstruments).where(eq(schema.tjInstruments.assetClass, "forex")).limit(1);
  if (existing) return existing;
  const [row] = await db()
    .insert(schema.tjInstruments)
    .values({
      assetClass: "forex",
      symbol: "EURUSD",
      displayName: "EUR/USD",
      baseAsset: EURUSD_SPEC.baseCurrency,
      quoteCurrency: EURUSD_SPEC.quoteCurrency,
      marketType: "forex",
      contractType: "linear",
      settlementCurrency: EURUSD_SPEC.quoteCurrency,
      contractSize: EURUSD_SPEC.contractSize,
      pipSize: EURUSD_SPEC.pipSize,
      pricePrecision: 5,
      quantityPrecision: 2,
      quantityUnit: "lots",
      active: true,
    })
    .returning();
  return row;
}

export async function updateForexInstrument(id: string, input: ForexInstrumentInput) {
  const [row] = await db()
    .update(schema.tjInstruments)
    .set({
      contractSize: input.contractSize,
      pipSize: input.pipSize,
      tickSize: input.tickSize ?? null,
      pricePrecision: input.pricePrecision,
      quantityPrecision: input.quantityPrecision,
      minQuantity: input.minQuantity ?? null,
      commissionPerLot: input.commissionPerLot ?? null,
      notes: input.notes,
      active: input.active,
    })
    .where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "forex")))
    .returning();
  if (!row) throw new JournalError("That instrument no longer exists.");
  return row;
}

export type CryptoInstrumentInput = {
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteCurrency: string;
  marketType: string;
  contractType: "linear" | "inverse";
  settlementCurrency: string;
  contractSize: number;
  tickSize?: number | null;
  pricePrecision: number;
  quantityPrecision: number;
  minQuantity?: number | null;
  quantityUnit: string;
  makerFeeRate?: number | null;
  takerFeeRate?: number | null;
  marginRate?: number | null;
  notes: string;
  active: boolean;
};

export async function listCryptoInstruments(q?: string) {
  const where = [eq(schema.tjInstruments.assetClass, "crypto")];
  if (q) where.push(ilike(schema.tjInstruments.symbol, `%${q}%`));
  return db()
    .select()
    .from(schema.tjInstruments)
    .where(and(...where))
    .orderBy(asc(schema.tjInstruments.symbol));
}

export async function createCryptoInstrument(input: CryptoInstrumentInput) {
  const symbol = input.symbol.trim().toUpperCase();
  const existing = await db()
    .select({ id: schema.tjInstruments.id })
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "crypto"), eq(schema.tjInstruments.symbol, symbol), eq(schema.tjInstruments.marketType, input.marketType)))
    .limit(1);
  if (existing.length) throw new JournalError("An instrument with that symbol and market type already exists.", "symbol");
  const [row] = await db()
    .insert(schema.tjInstruments)
    .values({ ...input, assetClass: "crypto", symbol })
    .returning();
  return row;
}

export async function updateCryptoInstrument(id: string, input: CryptoInstrumentInput) {
  const symbol = input.symbol.trim().toUpperCase();
  const [row] = await db()
    .update(schema.tjInstruments)
    .set({ ...input, symbol })
    .where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "crypto")))
    .returning();
  if (!row) throw new JournalError("That instrument no longer exists.");
  return row;
}

export async function setCryptoInstrumentActive(id: string, active: boolean) {
  await db().update(schema.tjInstruments).set({ active }).where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "crypto")));
}

export async function deleteCryptoInstrument(id: string) {
  const [used] = await db().select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.instrumentId, id)).limit(1);
  if (used) throw new JournalError("This instrument is used by at least one trade. Deactivate it instead.");
  await db().delete(schema.tjInstruments).where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "crypto")));
}
