import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";
import { blockingIssues } from "../calc/common";
import { calculateCrypto, type CryptoSpec } from "../calc/crypto";
import { calculateForex, forexSpecFromInstrument, type ForexSpec } from "../calc/forex";
import { forexSession } from "../calc/time";
import type { ImportPresetId } from "../import/presets";
import type { ParsedTradeRow, RowIssue } from "../import/mapping";
import { duplicateKey } from "../import/duplicates";
import { resolveForexSymbol } from "../import/symbols";
import { slugify } from "@/lib/slug";
import { loadJournalSettings, toDateKey } from "./common";

/**
 * Import data layer: reading batch history, fetching the keys needed for
 * duplicate detection, and committing/rolling back a batch. Every write
 * happens in one transaction per batch, so a batch is either fully created
 * or not created at all; a rollback only ever removes exactly that batch's
 * trades. Server Actions in lib/journal/actions/import.ts do the
 * authentication, request validation and cache invalidation around these.
 */

export type ImportBatchRow = typeof schema.tjImportBatches.$inferSelect;

export async function listImportBatches(): Promise<ImportBatchRow[]> {
  return db().select().from(schema.tjImportBatches).orderBy(desc(schema.tjImportBatches.createdAt));
}

export async function getImportBatch(id: string): Promise<ImportBatchRow | null> {
  const [row] = await db().select().from(schema.tjImportBatches).where(eq(schema.tjImportBatches.id, id)).limit(1);
  return row ?? null;
}

/**
 * Existing duplicate keys for every trade already on this account (any batch,
 * any status), including trades in Recently deleted: those still hold their
 * (account, external id), so they block a re-import (see loadDeletedDupKeys).
 */
export async function loadExistingDupKeys(accountId: string): Promise<string[]> {
  const rows = await db()
    .select({ externalId: schema.tjTrades.externalId, openedAt: schema.tjTrades.openedAt, entryPrice: schema.tjTrades.entryPrice, quantity: schema.tjTrades.quantity })
    .from(schema.tjTrades)
    .where(eq(schema.tjTrades.accountId, accountId));
  return rows.map((r) => duplicateKey({ accountId, externalId: r.externalId, openedAt: r.openedAt.toISOString(), entryPrice: r.entryPrice, quantity: r.quantity }));
}

/** Duplicate key → label of a trade in Recently deleted on this account. A matching import row is never resurrected silently. */
export async function loadDeletedDupKeys(accountId: string): Promise<Map<string, string>> {
  const rows = await db()
    .select({
      externalId: schema.tjTrades.externalId,
      openedAt: schema.tjTrades.openedAt,
      entryPrice: schema.tjTrades.entryPrice,
      quantity: schema.tjTrades.quantity,
      tradeDate: schema.tjTrades.tradeDate,
      direction: schema.tjTrades.direction,
      symbol: schema.tjInstruments.symbol,
    })
    .from(schema.tjTrades)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, schema.tjTrades.instrumentId))
    .where(and(eq(schema.tjTrades.accountId, accountId), isNotNull(schema.tjTrades.deletedAt)));
  return new Map(
    rows.map((r) => [
      duplicateKey({ accountId, externalId: r.externalId, openedAt: r.openedAt.toISOString(), entryPrice: r.entryPrice, quantity: r.quantity }),
      `${r.symbol} ${r.direction} on ${r.tradeDate}${r.externalId ? ` (ticket ${r.externalId})` : ""}`,
    ]),
  );
}

/** The import message for a row that matches a soft-deleted trade. */
export function deletedDuplicateMessage(label: string): string {
  return `Matches ${label}, which was deleted earlier: restore it from Recently deleted, or delete it permanently first, then import again.`;
}

export type CommitInput = {
  assetClass: AssetClass;
  accountId: string;
  phaseId: string | null;
  format: ImportPresetId;
  filename: string;
  rows: ParsedTradeRow[];
  mappingErrors: RowIssue[];
  skippedCount: number;
};

export type CommitResult = { batchId: string; created: number; duplicates: number; errors: number; errorDetail: { row: number; message: string }[] };

export async function commitImportBatch(input: CommitInput): Promise<CommitResult> {
  const [account] = await db().select().from(schema.tjAccounts).where(eq(schema.tjAccounts.id, input.accountId)).limit(1);
  if (!account) throw new Error("Account not found.");

  const existingKeys = new Set(await loadExistingDupKeys(input.accountId));
  const deletedKeys = await loadDeletedDupKeys(input.accountId);
  const seenInBatch = new Set<string>();
  const errorDetail: { row: number; message: string }[] = input.mappingErrors.map((e) => ({ row: e.row, message: e.message }));
  let duplicates = 0;

  // Forex: only active, configured pairs are ever matched (an unknown symbol is reported, never created).
  const instruments =
    input.assetClass === "forex"
      ? await db().select().from(schema.tjInstruments).where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.active, true)))
      : await db().select().from(schema.tjInstruments).where(eq(schema.tjInstruments.assetClass, "crypto"));
  const instrumentBySymbol = new Map(instruments.map((i) => [i.symbol.toUpperCase(), i]));
  const forexSymbols = input.assetClass === "forex" ? instruments.map((i) => i.symbol.toUpperCase()) : [];
  const settings = input.assetClass === "forex" ? await loadJournalSettings() : null;

  type ToInsert = {
    parsed: ParsedTradeRow;
    instrumentId: string;
    direction: "long" | "short";
    net: number | null;
    gross: number | null;
    initialRisk: number | null;
    riskPct: number | null;
    plannedRr: number | null;
    realizedR: number | null;
    conversion: { from: string; to: string; rate: number; method: string } | null;
    pips?: number | null;
    pipValue?: number | null;
    contractSize: number;
    pipSize?: number;
    conversionRate?: number | null;
    cryptoMarketType?: string;
    cryptoContractType?: string;
    cryptoSettlement?: string;
    cryptoMargin?: number | null;
    fees?: number;
    funding?: number | null;
  };
  const toInsert: ToInsert[] = [];

  for (const parsed of input.rows) {
    const key = duplicateKey({
      accountId: input.accountId,
      externalId: parsed.externalId,
      openedAt: (parsed.openedAt as Date).toISOString(),
      entryPrice: parsed.entryPrice as number,
      quantity: parsed.quantity as number,
    });
    const deletedLabel = deletedKeys.get(key);
    if (deletedLabel && !seenInBatch.has(key)) {
      // Reported as a row error, never re-created or restored silently.
      seenInBatch.add(key);
      errorDetail.push({ row: parsed.row, message: deletedDuplicateMessage(deletedLabel) });
      continue;
    }
    if (existingKeys.has(key) || seenInBatch.has(key)) {
      duplicates += 1;
      continue;
    }
    seenInBatch.add(key);

    const symbol =
      input.assetClass === "forex"
        ? parsed.symbol
          ? (resolveForexSymbol(parsed.symbol, forexSymbols) ?? parsed.symbol.toUpperCase())
          : forexSymbols.length === 1
            ? forexSymbols[0]
            : ""
        : (parsed.symbol ?? "").toUpperCase();
    const instrument = instrumentBySymbol.get(symbol);
    if (!instrument) {
      errorDetail.push({
        row: parsed.row,
        message:
          input.assetClass === "forex"
            ? `"${parsed.symbol ?? "(no symbol)"}" is not one of your active Forex pairs. Add it under Instruments first.`
            : `Unknown instrument "${symbol || "(none)"}". Add it under Trading instruments first.`,
      });
      continue;
    }

    const commission = Math.abs(parsed.commission ?? 0);
    if (input.assetClass === "forex") {
      const spec: ForexSpec = forexSpecFromInstrument(instrument);
      const result = calculateForex(
        {
          direction: parsed.direction as "long" | "short",
          entry: parsed.entryPrice as number,
          exit: parsed.exitPrice,
          stop: parsed.stopLoss,
          target: parsed.takeProfit,
          lots: parsed.quantity as number,
          accountCurrency: account.currency,
          balanceAtEntry: account.startingBalance,
          commission,
          swap: parsed.financing ?? 0,
          manualGross: parsed.profit ?? undefined,
        },
        spec,
      );
      // Informational issues (e.g. risk left empty without a rate) never reject a row.
      const blocking = blockingIssues(result.issues, "closed");
      if (blocking.length) {
        errorDetail.push({ row: parsed.row, message: blocking.map((i) => i.message).join(" ") });
        continue;
      }
      toInsert.push({
        parsed,
        instrumentId: instrument.id,
        direction: parsed.direction as "long" | "short",
        net: result.net,
        gross: result.gross,
        initialRisk: result.initialRisk,
        riskPct: result.riskPct,
        plannedRr: result.plannedRR,
        realizedR: result.realizedR,
        conversion: result.conversion,
        pips: result.pips,
        pipValue: result.pipValue,
        contractSize: spec.contractSize,
        pipSize: spec.pipSize,
        conversionRate: result.conversion?.rate ?? null,
      });
    } else {
      const spec: CryptoSpec = {
        marketType: instrument.marketType as CryptoSpec["marketType"],
        contractType: (instrument.contractType ?? "linear") as CryptoSpec["contractType"],
        baseAsset: instrument.baseAsset,
        quoteCurrency: instrument.quoteCurrency,
        settlementCurrency: instrument.settlementCurrency,
        contractSize: instrument.contractSize,
        makerFeeRate: instrument.makerFeeRate,
        takerFeeRate: instrument.takerFeeRate,
      };
      const result = calculateCrypto(
        {
          direction: parsed.direction as "long" | "short",
          entry: parsed.entryPrice as number,
          exit: parsed.exitPrice,
          stop: parsed.stopLoss,
          target: parsed.takeProfit,
          quantity: parsed.quantity as number,
          accountCurrency: account.currency,
          balanceAtEntry: account.startingBalance,
          // Exchanges list fees as negative or positive; the journal stores them as a positive cost.
          fees: parsed.commission === null || parsed.commission === undefined ? undefined : Math.abs(parsed.commission),
          funding: parsed.financing,
          manualGross: parsed.profit ?? undefined,
        },
        spec,
      );
      // Informational issues (e.g. risk left empty without a rate) never reject a row.
      const blocking = blockingIssues(result.issues, "closed");
      if (blocking.length) {
        errorDetail.push({ row: parsed.row, message: blocking.map((i) => i.message).join(" ") });
        continue;
      }
      toInsert.push({
        parsed,
        instrumentId: instrument.id,
        direction: parsed.direction as "long" | "short",
        net: result.net,
        gross: result.gross,
        initialRisk: result.initialRisk,
        riskPct: result.riskPct,
        plannedRr: result.plannedRR,
        realizedR: result.realizedR,
        conversion: result.conversion,
        contractSize: instrument.contractSize,
        cryptoMarketType: instrument.marketType,
        cryptoContractType: instrument.contractType ?? "linear",
        cryptoSettlement: instrument.settlementCurrency,
        cryptoMargin: result.marginUsed,
        fees: result.fees,
        funding: parsed.financing ?? null,
        conversionRate: result.conversion?.rate ?? null,
      });
    }
  }

  const batchId = await db().transaction(async (tx) => {
    const [batch] = await tx
      .insert(schema.tjImportBatches)
      .values({
        assetClass: input.assetClass,
        accountId: input.accountId,
        format: input.format,
        filename: input.filename,
        rowCount: input.rows.length + input.mappingErrors.length + input.skippedCount,
        createdCount: 0,
        duplicateCount: duplicates,
        errorCount: errorDetail.length,
        errors: errorDetail,
      })
      .returning();

    const existingSlugs = new Set<string>();
    async function uniqueTradeSlug(base: string): Promise<string> {
      const root = slugify(base).slice(0, 70) || "trade";
      for (let i = 1; i < 500; i += 1) {
        const candidate = i === 1 ? root : `${root}-${i}`;
        if (existingSlugs.has(candidate)) continue;
        const [hit] = await tx.select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.slug, candidate)).limit(1);
        if (!hit) {
          existingSlugs.add(candidate);
          return candidate;
        }
      }
      return `${root}-${crypto.randomUUID().slice(0, 8)}`;
    }

    for (const item of toInsert) {
      const { parsed } = item;
      const openedAt = parsed.openedAt as Date;
      const closedAt = parsed.closedAt ?? (parsed.exitPrice ? openedAt : null);
      const tradeDate = toDateKey(closedAt ?? openedAt) as string;
      const status = closedAt && parsed.exitPrice ? "closed" : "open";
      const slug = await uniqueTradeSlug(`${item.instrumentId.slice(0, 4)}-${tradeDate}-${parsed.externalId ?? crypto.randomUUID().slice(0, 6)}`);

      const [trade] = await tx
        .insert(schema.tjTrades)
        .values({
          slug,
          assetClass: input.assetClass,
          accountId: input.accountId,
          phaseId: input.phaseId,
          instrumentId: item.instrumentId,
          direction: item.direction,
          status,
          publication: "draft",
          tradeDate,
          openedAt,
          closedAt,
          entryPrice: parsed.entryPrice as number,
          exitPrice: parsed.exitPrice,
          stopLoss: parsed.stopLoss,
          takeProfit: parsed.takeProfit,
          quantity: parsed.quantity as number,
          initialRisk: item.initialRisk,
          riskPct: item.riskPct,
          plannedRr: item.plannedRr,
          currency: account.currency,
          grossPnl: item.gross,
          commission: Math.abs(parsed.commission ?? 0),
          financing: parsed.financing ?? 0,
          otherCosts: 0,
          netPnl: item.net,
          pnlSource: parsed.profit !== null ? "manual" : "calculated",
          realizedR: item.realizedR,
          conversion: item.conversion,
          // Sessions apply to every forex pair, imported or entered by hand.
          session: input.assetClass === "forex" ? forexSession(openedAt, settings?.sessions) : null,
          importBatchId: batch.id,
          externalId: parsed.externalId,
        })
        .returning();

      if (input.assetClass === "forex") {
        await tx.insert(schema.tjForexDetails).values({
          tradeId: trade.id,
          contractSize: item.contractSize,
          pipSize: item.pipSize ?? 0.0001,
          pips: item.pips ?? null,
          pipValue: item.pipValue ?? null,
          quoteToAccountRate: item.conversionRate ?? null,
        });
      } else {
        await tx.insert(schema.tjCryptoDetails).values({
          tradeId: trade.id,
          marketType: item.cryptoMarketType as string,
          contractType: item.cryptoContractType as string,
          contractSize: item.contractSize,
          settlementCurrency: item.cryptoSettlement as string,
          marginUsed: item.cryptoMargin ?? null,
          takerFees: item.fees ?? null,
          fundingFees: item.funding ?? null,
          settlementToAccountRate: item.conversionRate ?? null,
        });
      }
    }

    await tx.update(schema.tjImportBatches).set({ createdCount: toInsert.length, errorCount: errorDetail.length, errors: errorDetail }).where(eq(schema.tjImportBatches.id, batch.id));
    return batch.id;
  });

  return { batchId, created: toInsert.length, duplicates, errors: errorDetail.length, errorDetail };
}

export async function rollbackImportBatch(batchId: string): Promise<{ removed: number }> {
  return db().transaction(async (tx) => {
    const trades = await tx.select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.importBatchId, batchId));
    if (trades.length) {
      await tx.delete(schema.tjTrades).where(inArray(schema.tjTrades.id, trades.map((t) => t.id)));
    }
    await tx.update(schema.tjImportBatches).set({ rolledBackAt: new Date() }).where(eq(schema.tjImportBatches.id, batchId));
    return { removed: trades.length };
  });
}
