import "server-only";
import { and, asc, eq, ilike } from "drizzle-orm";
import { db, schema } from "@/db";
import { EURUSD_SPEC } from "../calc/forex";
import { JournalError } from "./common";

/**
 * Trading instruments. Forex pairs are full CRUD (any spot-FX pair: its own
 * base/quote, contract size, pip size, precision, commission per lot);
 * EURUSD is seeded and re-created by ensureEurUsdInstrument if missing.
 * Crypto instruments are full CRUD too. An instrument a trade uses can be
 * deactivated, never deleted.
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

/** A new (or fully edited) Forex pair. The symbol is BASE+QUOTE, e.g. GBPUSD. */
export type ForexPairInput = ForexInstrumentInput & {
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteCurrency: string;
};

/** Validates a pair's identity and spec; throws a JournalError tied to the field. */
export function validateForexPair(input: ForexPairInput): ForexPairInput & { symbol: string; baseAsset: string; quoteCurrency: string } {
  const symbol = input.symbol.trim().toUpperCase().replace(/[^A-Z]/g, "");
  const baseAsset = input.baseAsset.trim().toUpperCase();
  const quoteCurrency = input.quoteCurrency.trim().toUpperCase();
  if (!/^[A-Z]{6}$/.test(symbol)) throw new JournalError("A Forex symbol is six letters: the base then the quote currency, e.g. GBPUSD.", "symbol");
  if (!/^[A-Z]{3}$/.test(baseAsset)) throw new JournalError("The base currency is a three-letter code, e.g. GBP.", "baseAsset");
  if (!/^[A-Z]{3}$/.test(quoteCurrency)) throw new JournalError("The quote currency is a three-letter code, e.g. USD.", "quoteCurrency");
  if (baseAsset === quoteCurrency) throw new JournalError("The base and quote currencies must differ.", "quoteCurrency");
  if (symbol !== `${baseAsset}${quoteCurrency}`) throw new JournalError(`The symbol should be ${baseAsset}${quoteCurrency} for ${baseAsset}/${quoteCurrency}.`, "symbol");
  if (!(input.contractSize > 0)) throw new JournalError("The contract size must be greater than zero.", "contractSize");
  if (!(input.pipSize > 0)) throw new JournalError("The pip size must be greater than zero.", "pipSize");
  if (input.pipSize > 1) throw new JournalError("That pip size looks wrong: it is usually 0.0001, or 0.01 for JPY-quoted pairs.", "pipSize");
  if (!(Number.isInteger(input.pricePrecision) && input.pricePrecision >= 0 && input.pricePrecision <= 8)) {
    throw new JournalError("Price precision is a whole number of decimals between 0 and 8.", "pricePrecision");
  }
  // The pip must be representable at the quoted precision (a 0.0001 pip needs at least 4 decimals).
  const pipDecimals = Math.max(0, Math.ceil(-Math.log10(input.pipSize) - 1e-9));
  if (input.pricePrecision < pipDecimals) {
    throw new JournalError(`A pip of ${input.pipSize} needs at least ${pipDecimals} price decimals.`, "pricePrecision");
  }
  return { ...input, symbol, baseAsset, quoteCurrency };
}

/** Creates the EURUSD row once if it doesn't exist yet, then returns it. */
export async function ensureEurUsdInstrument() {
  const [existing] = await db()
    .select()
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.symbol, "EURUSD"), eq(schema.tjInstruments.marketType, "forex")))
    .limit(1);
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
    .onConflictDoNothing()
    .returning();
  if (row) return row;
  // Lost a race with a concurrent insert: read the winner.
  const [again] = await db()
    .select()
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.symbol, "EURUSD"), eq(schema.tjInstruments.marketType, "forex")))
    .limit(1);
  return again;
}

export async function listForexInstruments(opts: { activeOnly?: boolean } = {}) {
  const where = [eq(schema.tjInstruments.assetClass, "forex")];
  if (opts.activeOnly) where.push(eq(schema.tjInstruments.active, true));
  return db()
    .select()
    .from(schema.tjInstruments)
    .where(and(...where))
    .orderBy(asc(schema.tjInstruments.symbol));
}

export async function createForexInstrument(input: ForexPairInput) {
  const v = validateForexPair(input);
  const existing = await db()
    .select({ id: schema.tjInstruments.id })
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.symbol, v.symbol), eq(schema.tjInstruments.marketType, "forex")))
    .limit(1);
  if (existing.length) throw new JournalError(`${v.symbol} is already configured. Edit or reactivate it instead.`, "symbol");
  const [row] = await db()
    .insert(schema.tjInstruments)
    .values({
      assetClass: "forex",
      symbol: v.symbol,
      displayName: v.displayName.trim() || `${v.baseAsset}/${v.quoteCurrency}`,
      baseAsset: v.baseAsset,
      quoteCurrency: v.quoteCurrency,
      marketType: "forex",
      contractType: "linear",
      settlementCurrency: v.quoteCurrency,
      contractSize: v.contractSize,
      pipSize: v.pipSize,
      tickSize: v.tickSize ?? null,
      pricePrecision: v.pricePrecision,
      quantityPrecision: v.quantityPrecision,
      minQuantity: v.minQuantity ?? null,
      quantityUnit: "lots",
      commissionPerLot: v.commissionPerLot ?? null,
      notes: v.notes,
      active: v.active,
    })
    .returning();
  return row;
}

/**
 * Edits a Forex pair's spec. Stored trades keep the figures they were saved
 * with (each trade snapshots its contract and pip size); the new spec applies
 * to trades saved from now on. The symbol/base/quote can change only while no
 * trade uses the pair.
 */
export async function updateForexInstrument(id: string, input: ForexInstrumentInput | ForexPairInput) {
  const [current] = await db()
    .select()
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "forex")))
    .limit(1);
  if (!current) throw new JournalError("That instrument no longer exists.");
  const identity =
    "symbol" in input
      ? input
      : { symbol: current.symbol, displayName: current.displayName, baseAsset: current.baseAsset, quoteCurrency: current.quoteCurrency };
  const v = validateForexPair({ ...input, ...identity });
  if (v.symbol !== current.symbol || v.baseAsset !== current.baseAsset || v.quoteCurrency !== current.quoteCurrency) {
    const [used] = await db().select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.instrumentId, id)).limit(1);
    if (used) throw new JournalError("Trades already use this pair, so its currencies can't change. Add the other pair separately.", "symbol");
    const [clash] = await db()
      .select({ id: schema.tjInstruments.id })
      .from(schema.tjInstruments)
      .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.symbol, v.symbol), eq(schema.tjInstruments.marketType, "forex")))
      .limit(1);
    if (clash && clash.id !== id) throw new JournalError(`${v.symbol} is already configured.`, "symbol");
  }
  const [row] = await db()
    .update(schema.tjInstruments)
    .set({
      symbol: v.symbol,
      displayName: v.displayName.trim() || `${v.baseAsset}/${v.quoteCurrency}`,
      baseAsset: v.baseAsset,
      quoteCurrency: v.quoteCurrency,
      settlementCurrency: v.quoteCurrency,
      contractSize: v.contractSize,
      pipSize: v.pipSize,
      tickSize: v.tickSize ?? null,
      pricePrecision: v.pricePrecision,
      quantityPrecision: v.quantityPrecision,
      minQuantity: v.minQuantity ?? null,
      commissionPerLot: v.commissionPerLot ?? null,
      notes: v.notes,
      active: v.active,
    })
    .where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "forex")))
    .returning();
  if (!row) throw new JournalError("That instrument no longer exists.");
  return row;
}

export async function setForexInstrumentActive(id: string, active: boolean) {
  await db().update(schema.tjInstruments).set({ active }).where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "forex")));
}

export async function deleteForexInstrument(id: string) {
  const [used] = await db().select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.instrumentId, id)).limit(1);
  if (used) throw new JournalError("This pair is used by at least one trade. Deactivate it instead.");
  await db().delete(schema.tjInstruments).where(and(eq(schema.tjInstruments.id, id), eq(schema.tjInstruments.assetClass, "forex")));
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
