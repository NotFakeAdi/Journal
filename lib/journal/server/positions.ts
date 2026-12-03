import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";

/**
 * Trades that are still open, for the dashboard. Open trades never enter P&L,
 * win rate or R figures (only closed trades do); this is the place they show.
 * Owner-only: callers must have called requireOwner/requireOwnerPage.
 */
export type OpenPosition = {
  id: string;
  assetClass: AssetClass;
  symbol: string;
  baseAsset: string;
  quoteCurrency: string;
  quantityUnit: string;
  direction: "long" | "short";
  quantity: number;
  contractSize: number | null;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  /** Account currency. */
  initialRisk: number | null;
  riskPct: number | null;
  currency: string;
  leverage: number | null;
  /** Quantity × contract size × entry, in the quote currency (linear); null when it can't be valued. */
  notional: number | null;
  openedAt: string;
  accountName: string;
};

export async function loadOpenPositions(): Promise<OpenPosition[]> {
  const t = schema.tjTrades;
  const i = schema.tjInstruments;
  const a = schema.tjAccounts;
  const c = schema.tjCryptoDetails;
  const f = schema.tjForexDetails;
  const rows = await db()
    .select({
      id: t.id,
      assetClass: t.assetClass,
      symbol: i.symbol,
      baseAsset: i.baseAsset,
      quoteCurrency: i.quoteCurrency,
      quantityUnit: i.quantityUnit,
      direction: t.direction,
      quantity: t.quantity,
      cryptoContractSize: c.contractSize,
      contractType: c.contractType,
      forexContractSize: f.contractSize,
      entryPrice: t.entryPrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      initialRisk: t.initialRisk,
      riskPct: t.riskPct,
      currency: t.currency,
      leverage: c.leverage,
      openedAt: t.openedAt,
      accountName: a.nickname,
    })
    .from(t)
    .innerJoin(i, eq(i.id, t.instrumentId))
    .innerJoin(a, eq(a.id, t.accountId))
    .leftJoin(c, eq(c.tradeId, t.id))
    .leftJoin(f, eq(f.tradeId, t.id))
    .where(and(eq(t.status, "open"), isNull(t.deletedAt)))
    .orderBy(asc(t.openedAt));

  return rows.map((r) => {
    const contractSize = r.cryptoContractSize ?? r.forexContractSize ?? null;
    const notional =
      contractSize && r.contractType !== "inverse" ? Math.round(r.quantity * contractSize * r.entryPrice * 100) / 100 : r.contractType === "inverse" && contractSize ? Math.round(r.quantity * contractSize * 100) / 100 : null;
    return {
      id: r.id,
      assetClass: r.assetClass,
      symbol: r.symbol,
      baseAsset: r.baseAsset,
      quoteCurrency: r.quoteCurrency,
      quantityUnit: r.quantityUnit,
      direction: r.direction,
      quantity: r.quantity,
      contractSize,
      entryPrice: r.entryPrice,
      stopLoss: r.stopLoss,
      takeProfit: r.takeProfit,
      initialRisk: r.initialRisk,
      riskPct: r.riskPct,
      currency: r.currency,
      leverage: r.leverage,
      notional,
      openedAt: r.openedAt.toISOString(),
      accountName: r.accountName,
    };
  });
}
