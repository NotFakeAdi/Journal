import "server-only";
import { grossFromNet } from "../calc/common";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, type SQL } from "drizzle-orm";
import { db, schema, type Database } from "@/db";
import type { AssetClass, Direction, Publication, TradeStatus } from "../constants";
import { isNum, round } from "../calc/common";
import { calculateCrypto, feeFromRate, settlementToAccount, type CryptoSpec } from "../calc/crypto";
import { calculateForex, forexSpecFromInstrument, type ForexSpec } from "../calc/forex";
import { summarizeFills } from "../calc/fills";
import { forexSession, zonedParts } from "../calc/time";
import { JournalError, loadJournalSettings, uniqueSlug, type Tx } from "./common";
import { checkTradeTimes, type CryptoTradeInput, type ForexTradeInput } from "../trade-input";

/**
 * Trade persistence: one transaction per write. Every derived number (P&L,
 * risk, R, pips/pip value or fees/margin) is recomputed here from the stored
 * inputs with calculateForex/calculateCrypto — numbers sent by a client are
 * never trusted.
 */

type AnyTx = Tx | Database;

async function loadAccount(tx: AnyTx, accountId: string, assetClass: AssetClass) {
  const [account] = await tx.select().from(schema.tjAccounts).where(eq(schema.tjAccounts.id, accountId)).limit(1);
  if (!account) throw new JournalError("Choose an account.", "accountId");
  if (account.assetClass !== assetClass) {
    throw new JournalError(`That account is for ${account.assetClass === "forex" ? "Forex" : "Crypto"}, not this asset class.`, "accountId");
  }
  return account;
}

async function loadPhase(tx: AnyTx, phaseId: string | null | undefined, accountId: string) {
  if (!phaseId) return null;
  const [phase] = await tx.select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.id, phaseId)).limit(1);
  if (!phase || phase.accountId !== accountId) throw new JournalError("That phase doesn't belong to the chosen account.", "phaseId");
  return phase;
}

/** The seeded EURUSD pair, when it exists and is active (default for legacy callers that send no instrument). */
export async function loadEurUsdInstrument(tx: AnyTx = db()) {
  const [row] = await tx
    .select()
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.symbol, "EURUSD"), eq(schema.tjInstruments.active, true)))
    .limit(1);
  return row ?? null;
}

/** The chosen Forex pair: must exist, be a forex instrument and be active. */
export async function loadForexInstrument(tx: AnyTx, instrumentId: string | null | undefined, keepInactiveId?: string | null) {
  if (!instrumentId) {
    const fallback = await loadEurUsdInstrument(tx);
    if (!fallback) throw new JournalError("Choose the Forex pair you traded.", "instrumentId");
    return fallback;
  }
  const [row] = await tx.select().from(schema.tjInstruments).where(eq(schema.tjInstruments.id, instrumentId)).limit(1);
  if (!row) throw new JournalError("That Forex pair no longer exists.", "instrumentId");
  if (row.assetClass !== "forex") throw new JournalError("Choose a Forex pair, not a crypto instrument.", "instrumentId");
  // An edit may keep a pair that has since been deactivated; new use of an inactive pair is refused.
  if (!row.active && row.id !== keepInactiveId) throw new JournalError(`${row.symbol} is inactive. Reactivate it on the Instruments page first.`, "instrumentId");
  return row;
}

async function currentInstrumentId(tx: AnyTx, tradeId: string | null): Promise<string | null> {
  if (!tradeId) return null;
  const [row] = await tx.select({ instrumentId: schema.tjTrades.instrumentId }).from(schema.tjTrades).where(eq(schema.tjTrades.id, tradeId)).limit(1);
  if (!row) throw new JournalError("That trade no longer exists.");
  return row.instrumentId;
}

async function loadCryptoInstrument(tx: AnyTx, instrumentId: string, keepInactiveId?: string | null) {
  const [row] = await tx.select().from(schema.tjInstruments).where(eq(schema.tjInstruments.id, instrumentId)).limit(1);
  if (!row) throw new JournalError("That instrument no longer exists.", "instrumentId");
  if (row.assetClass !== "crypto") throw new JournalError("Choose a crypto instrument.", "instrumentId");
  if (!row.active && row.id !== keepInactiveId) throw new JournalError("That instrument is inactive. Reactivate it on the Instruments page first.", "instrumentId");
  return row;
}

async function resolveStrategyAndTagLinks(tx: AnyTx, strategyIds: string[], mistakeTagIds: string[]) {
  if (strategyIds.length) {
    const rows = await tx.select({ id: schema.tjStrategies.id }).from(schema.tjStrategies).where(inArray(schema.tjStrategies.id, strategyIds));
    if (rows.length !== new Set(strategyIds).size) throw new JournalError("One of the chosen strategies or setups no longer exists.", "strategyIds");
  }
  if (mistakeTagIds.length) {
    const rows = await tx.select({ id: schema.tjTags.id }).from(schema.tjTags).where(inArray(schema.tjTags.id, mistakeTagIds));
    if (rows.length !== new Set(mistakeTagIds).size) throw new JournalError("One of the chosen mistake tags no longer exists.", "mistakeTagIds");
  }
}

async function writeLinks(tx: AnyTx, tradeId: string, strategyIds: string[], mistakeTagIds: string[], media: { mediaId: string; kind: string; caption: string; position: number }[]) {
  await tx.delete(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.tradeId, tradeId));
  await tx.delete(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, tradeId));
  await tx.delete(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, tradeId));
  await tx.delete(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, tradeId));
  if (strategyIds.length) await tx.insert(schema.tjTradeStrategies).values(strategyIds.map((strategyId) => ({ tradeId, strategyId })));
  if (mistakeTagIds.length) await tx.insert(schema.tjTradeTags).values(mistakeTagIds.map((tagId) => ({ tradeId, tagId })));
  if (media.length) {
    await tx.insert(schema.tjTradeMedia).values(media.map((m) => ({ tradeId, mediaId: m.mediaId, kind: m.kind, caption: m.caption, position: m.position })));
  }
}

async function writeFills(tx: AnyTx, tradeId: string, fills: ForexTradeInput["fills"]) {
  if (!fills.length) return;
  await tx.insert(schema.tjTradeExecutions).values(
    fills.map((f) => ({ tradeId, side: f.side, executedAt: new Date(f.executedAt), price: f.price, quantity: f.quantity, fee: f.fee, note: f.note })),
  );
}

/* --------------------------------- Forex --------------------------------- */

export type SaveResult = { id: string; slug: string };

export async function createForexTrade(input: ForexTradeInput): Promise<SaveResult> {
  return db().transaction(async (tx) => writeForexTrade(tx, null, input));
}

export async function updateForexTrade(id: string, input: ForexTradeInput): Promise<SaveResult> {
  return db().transaction(async (tx) => writeForexTrade(tx, id, input));
}

async function writeForexTrade(tx: Tx, existingId: string | null, input: ForexTradeInput): Promise<SaveResult> {
  const timeIssues = checkTradeTimes(input);
  if (timeIssues.length) throw new JournalError(timeIssues[0].message, timeIssues[0].field);

  const account = await loadAccount(tx, input.accountId, "forex");
  await loadPhase(tx, input.phaseId, input.accountId);
  const instrument = await loadForexInstrument(tx, input.instrumentId, await currentInstrumentId(tx, existingId));
  await resolveStrategyAndTagLinks(tx, input.strategyIds, input.mistakeTagIds);

  const settings = await loadJournalSettings();
  const spec: ForexSpec = forexSpecFromInstrument(instrument);

  let entry = input.entryPrice;
  let exit = input.exitPrice ?? null;
  let quantity = input.quantity;
  if (input.fills.length) {
    const fs = summarizeFills(input.fills, "linear");
    if (fs.averageEntry !== null) entry = fs.averageEntry;
    if (fs.averageExit !== null) exit = fs.averageExit;
    if (fs.entryQuantity > 0) quantity = fs.entryQuantity;
  }

  const calc = calculateForex(
    {
      direction: input.direction,
      entry,
      exit,
      stop: input.stopLoss,
      target: input.takeProfit,
      lots: quantity,
      accountCurrency: account.currency,
      balanceAtEntry: input.balanceAtEntry,
      commission: input.commission,
      swap: input.swap,
      otherCosts: input.otherCosts,
      quoteToAccountRate: input.quoteToAccountRate,
      manualGross:
        input.pnlSource === "manual"
          ? input.manualGross
          : input.pnlSource === "manual_net" && typeof input.manualGross === "number"
            ? grossFromNet(input.manualGross, { commission: input.commission, financing: input.swap, otherCosts: input.otherCosts })
            : null,
      manualRisk: input.riskBasis === "manual" ? input.manualRisk : null,
    },
    spec,
  );

  const openedAt = new Date(input.openedAt);
  const closedAt = input.closedAt ? new Date(input.closedAt) : null;
  const tradeDate = input.tradeDate || zonedParts(openedAt, settings.timeZone).dateKey;
  const session = !input.session || input.session === "auto" ? forexSession(openedAt, settings.sessions) : input.session;

  const base = {
    assetClass: "forex" as const,
    accountId: input.accountId,
    phaseId: input.phaseId || null,
    instrumentId: instrument.id,
    direction: input.direction,
    status: input.status,
    tradeDate,
    openedAt,
    closedAt,
    entryPrice: entry,
    exitPrice: exit,
    stopLoss: input.stopLoss ?? null,
    takeProfit: input.takeProfit ?? null,
    quantity,
    initialRisk: calc.initialRisk,
    riskPct: calc.riskPct,
    riskBasis: input.riskBasis,
    balanceAtEntry: input.balanceAtEntry ?? null,
    plannedRr: calc.plannedRR,
    currency: account.currency,
    grossPnl: input.status === "cancelled" ? null : calc.gross,
    commission: input.commission,
    financing: input.swap,
    otherCosts: input.otherCosts,
    netPnl: input.status === "cancelled" ? null : calc.net,
    pnlSource: input.pnlSource,
    realizedR: input.status === "cancelled" ? null : calc.realizedR,
    conversion: calc.conversion,
    mae: input.mae ?? null,
    mfe: input.mfe ?? null,
    session,
    timeframe: input.timeframe,
    marketBias: input.marketBias,
    entryModel: input.entryModel,
    planFollowed: input.planFollowed ?? null,
    followedRules: input.followedRules ?? null,
    emotionBefore: input.emotionBefore,
    emotionDuring: input.emotionDuring,
    emotionAfter: input.emotionAfter,
    executionRating: input.executionRating ?? null,
    disciplineRating: input.disciplineRating ?? null,
    thesis: input.thesis,
    entryReason: input.entryReason,
    exitReason: input.exitReason,
    notes: input.notes,
    lesson: input.lesson,
    privateNotes: input.privateNotes,
  };

  const id = existingId ?? crypto.randomUUID();
  if (existingId) {
    await tx.update(schema.tjTrades).set(base).where(eq(schema.tjTrades.id, existingId));
  } else {
    const slug = await uniqueSlug(
      `${instrument.symbol}-${tradeDate}-${input.direction}`,
      async (candidate) => !!(await tx.select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.slug, candidate)).limit(1)).length,
      "trade",
    );
    await tx.insert(schema.tjTrades).values({ id, slug, publication: "draft", ...base });
  }

  await tx
    .insert(schema.tjForexDetails)
    .values({ tradeId: id, contractSize: spec.contractSize, pipSize: spec.pipSize, pips: calc.pips, pipValue: calc.pipValue, quoteToAccountRate: input.quoteToAccountRate ?? null })
    .onConflictDoUpdate({
      target: schema.tjForexDetails.tradeId,
      set: { contractSize: spec.contractSize, pipSize: spec.pipSize, pips: calc.pips, pipValue: calc.pipValue, quoteToAccountRate: input.quoteToAccountRate ?? null },
    });

  await writeLinks(tx, id, input.strategyIds, input.mistakeTagIds, input.media);
  await writeFills(tx, id, input.fills);

  const [row] = await tx.select({ slug: schema.tjTrades.slug }).from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
  return { id, slug: row!.slug };
}

/* -------------------------------- Crypto --------------------------------- */

function resolveCryptoFees(
  spec: CryptoSpec,
  input: CryptoTradeInput,
  accountCurrency: string,
  entry: number,
  exit: number | null,
  quantity: number,
): { total: number; makerFees: number; takerFees: number } {
  if (isNum(input.makerFees) || isNum(input.takerFees)) {
    const maker = input.makerFees ?? 0;
    const taker = input.takerFees ?? 0;
    return { total: round(maker + taker), makerFees: round(maker), takerFees: round(taker) };
  }
  if (isNum(input.fees)) {
    // A single entered total with no maker/taker split is recorded as taker fees.
    return { total: round(input.fees), makerFees: 0, takerFees: round(input.fees) };
  }
  const entryRate = input.entryLiquidity === "maker" ? spec.makerFeeRate : spec.takerFeeRate;
  const exitRate = input.exitLiquidity === "maker" ? spec.makerFeeRate : spec.takerFeeRate;
  let makerSettlement = 0;
  let takerSettlement = 0;
  if (isNum(entryRate) && entry > 0 && quantity > 0) {
    const amt = feeFromRate(spec, entry, quantity, entryRate);
    if (input.entryLiquidity === "maker") makerSettlement += amt;
    else takerSettlement += amt;
  }
  if (exit !== null && isNum(exitRate) && quantity > 0) {
    const amt = feeFromRate(spec, exit, quantity, exitRate);
    if (input.exitLiquidity === "maker") makerSettlement += amt;
    else takerSettlement += amt;
  }
  if (!makerSettlement && !takerSettlement) return { total: 0, makerFees: 0, takerFees: 0 };
  const price = exit ?? entry;
  const makerConv = makerSettlement ? settlementToAccount(makerSettlement, spec, accountCurrency, price, input.settlementToAccountRate) : null;
  const takerConv = takerSettlement ? settlementToAccount(takerSettlement, spec, accountCurrency, price, input.settlementToAccountRate) : null;
  const makerFees = round(makerConv?.value ?? 0, 8);
  const takerFees = round(takerConv?.value ?? 0, 8);
  return { total: round(makerFees + takerFees, 8), makerFees, takerFees };
}

export async function createCryptoTrade(input: CryptoTradeInput): Promise<SaveResult> {
  return db().transaction(async (tx) => writeCryptoTrade(tx, null, input));
}

export async function updateCryptoTrade(id: string, input: CryptoTradeInput): Promise<SaveResult> {
  return db().transaction(async (tx) => writeCryptoTrade(tx, id, input));
}

async function writeCryptoTrade(tx: Tx, existingId: string | null, input: CryptoTradeInput): Promise<SaveResult> {
  const timeIssues = checkTradeTimes(input);
  if (timeIssues.length) throw new JournalError(timeIssues[0].message, timeIssues[0].field);

  const account = await loadAccount(tx, input.accountId, "crypto");
  await loadPhase(tx, input.phaseId, input.accountId);
  const instrument = await loadCryptoInstrument(tx, input.instrumentId, await currentInstrumentId(tx, existingId));
  await resolveStrategyAndTagLinks(tx, input.strategyIds, input.mistakeTagIds);

  const settings = await loadJournalSettings();
  const contractSize = input.contractSize && input.contractSize > 0 ? input.contractSize : instrument.contractSize;
  const spec: CryptoSpec = {
    marketType: instrument.marketType as CryptoSpec["marketType"],
    contractType: instrument.contractType as CryptoSpec["contractType"],
    baseAsset: instrument.baseAsset,
    quoteCurrency: instrument.quoteCurrency,
    settlementCurrency: instrument.settlementCurrency,
    contractSize,
    makerFeeRate: instrument.makerFeeRate,
    takerFeeRate: instrument.takerFeeRate,
  };

  let entry = input.entryPrice;
  let exit = input.exitPrice ?? null;
  let quantity = input.quantity;
  if (input.fills.length) {
    const fs = summarizeFills(input.fills, spec.contractType);
    if (fs.averageEntry !== null) entry = fs.averageEntry;
    if (fs.averageExit !== null) exit = fs.averageExit;
    if (fs.entryQuantity > 0) quantity = fs.entryQuantity;
  }

  const fees = resolveCryptoFees(spec, input, account.currency, entry, exit, quantity);

  const calc = calculateCrypto(
    {
      direction: input.direction,
      entry,
      exit,
      stop: input.stopLoss,
      target: input.takeProfit,
      quantity,
      accountCurrency: account.currency,
      balanceAtEntry: input.balanceAtEntry,
      leverage: input.leverage,
      // A final broker P&L already includes fees: never estimate extra ones from the rates.
      fees: input.pnlSource === "manual_net" ? (fees.total ?? 0) : fees.total,
      entryLiquidity: input.entryLiquidity,
      exitLiquidity: input.exitLiquidity,
      funding: input.funding,
      otherCosts: input.otherCosts,
      settlementToAccountRate: input.settlementToAccountRate,
      manualGross:
        input.pnlSource === "manual"
          ? input.manualGross
          : input.pnlSource === "manual_net" && typeof input.manualGross === "number"
            ? grossFromNet(input.manualGross, { commission: fees.total ?? 0, financing: input.funding, otherCosts: input.otherCosts })
            : null,
      manualRisk: input.riskBasis === "manual" ? input.manualRisk : null,
    },
    spec,
  );

  const openedAt = new Date(input.openedAt);
  const closedAt = input.closedAt ? new Date(input.closedAt) : null;
  const tradeDate = input.tradeDate || zonedParts(openedAt, settings.timeZone).dateKey;

  const base = {
    assetClass: "crypto" as const,
    accountId: input.accountId,
    phaseId: input.phaseId || null,
    instrumentId: instrument.id,
    direction: input.direction,
    status: input.status,
    tradeDate,
    openedAt,
    closedAt,
    entryPrice: entry,
    exitPrice: exit,
    stopLoss: input.stopLoss ?? null,
    takeProfit: input.takeProfit ?? null,
    quantity,
    initialRisk: calc.initialRisk,
    riskPct: calc.riskPct,
    riskBasis: input.riskBasis,
    balanceAtEntry: input.balanceAtEntry ?? null,
    plannedRr: calc.plannedRR,
    currency: account.currency,
    grossPnl: input.status === "cancelled" ? null : calc.gross,
    commission: fees.total,
    financing: input.funding,
    otherCosts: input.otherCosts,
    netPnl: input.status === "cancelled" ? null : calc.net,
    pnlSource: input.pnlSource,
    realizedR: input.status === "cancelled" ? null : calc.realizedR,
    conversion: calc.conversion,
    mae: input.mae ?? null,
    mfe: input.mfe ?? null,
    session: null,
    timeframe: input.timeframe,
    marketBias: input.marketBias,
    entryModel: input.entryModel,
    planFollowed: input.planFollowed ?? null,
    followedRules: input.followedRules ?? null,
    emotionBefore: input.emotionBefore,
    emotionDuring: input.emotionDuring,
    emotionAfter: input.emotionAfter,
    executionRating: input.executionRating ?? null,
    disciplineRating: input.disciplineRating ?? null,
    thesis: input.thesis,
    entryReason: input.entryReason,
    exitReason: input.exitReason,
    notes: input.notes,
    lesson: input.lesson,
    privateNotes: input.privateNotes,
  };

  const id = existingId ?? crypto.randomUUID();
  if (existingId) {
    await tx.update(schema.tjTrades).set(base).where(eq(schema.tjTrades.id, existingId));
  } else {
    const slug = await uniqueSlug(
      `${instrument.symbol}-${tradeDate}-${input.direction}`,
      async (candidate) => !!(await tx.select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.slug, candidate)).limit(1)).length,
      "trade",
    );
    await tx.insert(schema.tjTrades).values({ id, slug, publication: "draft", ...base });
  }

  await tx
    .insert(schema.tjCryptoDetails)
    .values({
      tradeId: id,
      marketType: spec.marketType,
      contractType: spec.contractType,
      contractSize: spec.contractSize,
      settlementCurrency: spec.settlementCurrency,
      leverage: input.leverage ?? null,
      marginUsed: calc.marginUsed,
      liquidationPrice: input.liquidationPrice ?? null,
      makerFees: fees.makerFees,
      takerFees: fees.takerFees,
      fundingFees: input.funding,
      settlementToAccountRate: input.settlementToAccountRate ?? null,
    })
    .onConflictDoUpdate({
      target: schema.tjCryptoDetails.tradeId,
      set: {
        marketType: spec.marketType,
        contractType: spec.contractType,
        contractSize: spec.contractSize,
        settlementCurrency: spec.settlementCurrency,
        leverage: input.leverage ?? null,
        marginUsed: calc.marginUsed,
        liquidationPrice: input.liquidationPrice ?? null,
        makerFees: fees.makerFees,
        takerFees: fees.takerFees,
        fundingFees: input.funding,
        settlementToAccountRate: input.settlementToAccountRate ?? null,
      },
    });

  await writeLinks(tx, id, input.strategyIds, input.mistakeTagIds, input.media);
  await writeFills(tx, id, input.fills);

  const [row] = await tx.select({ slug: schema.tjTrades.slug }).from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
  return { id, slug: row!.slug };
}

/* ------------------------------ Lifecycle --------------------------------- */

export async function duplicateTrade(id: string): Promise<SaveResult> {
  return db().transaction(async (tx) => {
    const [source] = await tx.select().from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
    if (!source) throw new JournalError("That trade no longer exists.");
    const [strategies, tags, media, executions] = await Promise.all([
      tx.select({ strategyId: schema.tjTradeStrategies.strategyId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.tradeId, id)),
      tx.select({ tagId: schema.tjTradeTags.tagId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, id)),
      tx.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, id)),
      tx.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, id)),
    ]);
    const detail =
      source.assetClass === "forex"
        ? (await tx.select().from(schema.tjForexDetails).where(eq(schema.tjForexDetails.tradeId, id)).limit(1))[0]
        : (await tx.select().from(schema.tjCryptoDetails).where(eq(schema.tjCryptoDetails.tradeId, id)).limit(1))[0];

    const newId = crypto.randomUUID();
    const slug = await uniqueSlug(
      `${source.slug}-copy`,
      async (candidate) => !!(await tx.select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(eq(schema.tjTrades.slug, candidate)).limit(1)).length,
      "trade",
    );
    const {
      id: _sourceId,
      slug: _sourceSlug,
      createdAt: _c,
      updatedAt: _u,
      publication: _p,
      publishedAt: _pa,
      externalId: _ext,
      importBatchId: _batch,
      ...rest
    } = source;
    await tx.insert(schema.tjTrades).values({ ...rest, id: newId, slug, publication: "draft", publishedAt: null, externalId: null, importBatchId: null });

    if (source.assetClass === "forex" && detail) {
      const { tradeId: _t, ...detailRest } = detail as (typeof schema.tjForexDetails)["$inferSelect"];
      await tx.insert(schema.tjForexDetails).values({ ...detailRest, tradeId: newId });
    } else if (detail) {
      const { tradeId: _t, ...detailRest } = detail as (typeof schema.tjCryptoDetails)["$inferSelect"];
      await tx.insert(schema.tjCryptoDetails).values({ ...detailRest, tradeId: newId });
    }
    if (strategies.length) await tx.insert(schema.tjTradeStrategies).values(strategies.map((s) => ({ tradeId: newId, strategyId: s.strategyId })));
    if (tags.length) await tx.insert(schema.tjTradeTags).values(tags.map((t) => ({ tradeId: newId, tagId: t.tagId })));
    if (media.length) await tx.insert(schema.tjTradeMedia).values(media.map((m) => ({ tradeId: newId, mediaId: m.mediaId, kind: m.kind, caption: m.caption, position: m.position })));
    if (executions.length) {
      await tx
        .insert(schema.tjTradeExecutions)
        .values(executions.map((e) => ({ tradeId: newId, side: e.side, executedAt: e.executedAt, price: e.price, quantity: e.quantity, fee: e.fee, note: e.note })));
    }
    return { id: newId, slug };
  });
}

export async function setTradePublication(id: string, action: "publish" | "unpublish" | "archive" | "restore"): Promise<void> {
  const [trade] = await db().select({ publication: schema.tjTrades.publication }).from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
  if (!trade) throw new JournalError("That trade no longer exists.");
  const next: Record<typeof action, { publication: Publication; publishedAt: Date | null }> = {
    publish: { publication: "published", publishedAt: new Date() },
    unpublish: { publication: "draft", publishedAt: null },
    archive: { publication: "archived", publishedAt: trade.publication === "published" ? new Date() : null },
    restore: { publication: "draft", publishedAt: null },
  };
  await db()
    .update(schema.tjTrades)
    .set(next[action])
    .where(eq(schema.tjTrades.id, id));
}

export async function deleteTrade(id: string): Promise<void> {
  await db().delete(schema.tjTrades).where(eq(schema.tjTrades.id, id));
}

/* --------------------------------- Reads ---------------------------------- */

export type TradeDetail = {
  trade: typeof schema.tjTrades.$inferSelect;
  forex: typeof schema.tjForexDetails.$inferSelect | null;
  crypto: typeof schema.tjCryptoDetails.$inferSelect | null;
  executions: (typeof schema.tjTradeExecutions.$inferSelect)[];
  media: (typeof schema.tjTradeMedia.$inferSelect)[];
  strategyIds: string[];
  mistakeTagIds: string[];
};

export async function getTradeDetail(id: string): Promise<TradeDetail | null> {
  const [trade] = await db().select().from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
  if (!trade) return null;
  const [forexRows, cryptoRows, executions, media, strategies, tags] = await Promise.all([
    trade.assetClass === "forex" ? db().select().from(schema.tjForexDetails).where(eq(schema.tjForexDetails.tradeId, id)).limit(1) : Promise.resolve([]),
    trade.assetClass === "crypto" ? db().select().from(schema.tjCryptoDetails).where(eq(schema.tjCryptoDetails.tradeId, id)).limit(1) : Promise.resolve([]),
    db().select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, id)).orderBy(asc(schema.tjTradeExecutions.executedAt)),
    db().select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, id)).orderBy(asc(schema.tjTradeMedia.position)),
    db().select({ strategyId: schema.tjTradeStrategies.strategyId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.tradeId, id)),
    db().select({ tagId: schema.tjTradeTags.tagId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, id)),
  ]);
  return {
    trade,
    forex: forexRows[0] ?? null,
    crypto: cryptoRows[0] ?? null,
    executions,
    media,
    strategyIds: strategies.map((s) => s.strategyId),
    mistakeTagIds: tags.map((t) => t.tagId),
  };
}

export type TradeListFilter = {
  /** Omit for the combined Forex + Crypto history. */
  assetClass?: AssetClass;
  accountId?: string;
  phaseId?: string;
  direction?: Direction;
  status?: TradeStatus;
  publication?: Publication;
  instrumentId?: string;
  marketType?: string;
  from?: string;
  to?: string;
  strategyId?: string;
  tagId?: string;
  q?: string;
  sort?: "date" | "net" | "r" | "instrument" | "account";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type TradeListRow = {
  id: string;
  slug: string;
  assetClass: AssetClass;
  tradeDate: string;
  openedAt: Date;
  closedAt: Date | null;
  direction: Direction;
  status: TradeStatus;
  publication: Publication;
  accountId: string;
  accountNickname: string;
  phaseName: string | null;
  instrumentId: string;
  instrumentSymbol: string;
  marketType: string;
  pricePrecision: number;
  currency: string;
  entryPrice: number;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  quantity: number;
  initialRisk: number | null;
  plannedRr: number | null;
  netPnl: number | null;
  realizedR: number | null;
  riskPct: number | null;
  session: string | null;
  timeframe: string;
  entryModel: string;
  thesis: string;
  lesson: string;
};

export type TradeListResult = {
  items: TradeListRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  totals: { count: number; netByCurrency: Record<string, number>; totalR: number | null };
};

function buildTradeWhere(filter: TradeListFilter): SQL[] {
  const t = schema.tjTrades;
  const where: SQL[] = [];
  if (filter.assetClass) where.push(eq(t.assetClass, filter.assetClass));
  if (filter.accountId) where.push(eq(t.accountId, filter.accountId));
  if (filter.phaseId) where.push(eq(t.phaseId, filter.phaseId));
  if (filter.direction) where.push(eq(t.direction, filter.direction));
  if (filter.status) where.push(eq(t.status, filter.status));
  if (filter.publication) where.push(eq(t.publication, filter.publication));
  if (filter.instrumentId) where.push(eq(t.instrumentId, filter.instrumentId));
  if (filter.marketType) where.push(eq(schema.tjInstruments.marketType, filter.marketType));
  if (filter.from) where.push(gte(t.tradeDate, filter.from));
  if (filter.to) where.push(lte(t.tradeDate, filter.to));
  if (filter.q) {
    const term = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(t.notes, term), ilike(t.lesson, term), ilike(t.thesis, term), ilike(t.entryReason, term), ilike(t.exitReason, term), ilike(t.entryModel, term))!);
  }
  if (filter.strategyId) {
    where.push(
      inArray(
        t.id,
        db().select({ id: schema.tjTradeStrategies.tradeId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.strategyId, filter.strategyId)),
      ),
    );
  }
  if (filter.tagId) {
    where.push(inArray(t.id, db().select({ id: schema.tjTradeTags.tradeId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tagId, filter.tagId))));
  }
  return where;
}

export async function listTrades(filter: TradeListFilter): Promise<TradeListResult> {
  const t = schema.tjTrades;
  const where = buildTradeWhere(filter);
  const whereSql = where.length ? and(...where) : undefined;
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, filter.pageSize ?? 50));

  const sortCol =
    filter.sort === "net"
      ? t.netPnl
      : filter.sort === "r"
        ? t.realizedR
        : filter.sort === "instrument"
          ? schema.tjInstruments.symbol
          : filter.sort === "account"
            ? schema.tjAccounts.nickname
            : t.tradeDate;
  const order = filter.sortDir === "asc" ? asc(sortCol) : desc(sortCol);

  const query = db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      tradeDate: t.tradeDate,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      direction: t.direction,
      status: t.status,
      publication: t.publication,
      accountId: t.accountId,
      accountNickname: schema.tjAccounts.nickname,
      phaseName: schema.tjAccountPhases.name,
      instrumentId: t.instrumentId,
      instrumentSymbol: schema.tjInstruments.symbol,
      marketType: schema.tjInstruments.marketType,
      pricePrecision: schema.tjInstruments.pricePrecision,
      currency: t.currency,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      quantity: t.quantity,
      initialRisk: t.initialRisk,
      plannedRr: t.plannedRr,
      netPnl: t.netPnl,
      realizedR: t.realizedR,
      riskPct: t.riskPct,
      session: t.session,
      timeframe: t.timeframe,
      entryModel: t.entryModel,
      thesis: t.thesis,
      lesson: t.lesson,
    })
    .from(t)
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .leftJoin(schema.tjAccountPhases, eq(schema.tjAccountPhases.id, t.phaseId))
    .where(whereSql)
    .orderBy(order, desc(t.openedAt), desc(t.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const [items, totalsRows] = await Promise.all([
    query,
    db()
      .select({ currency: t.currency, net: t.netPnl, r: t.realizedR })
      .from(t)
      .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
      .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
      .where(whereSql),
  ]);

  // Totals are kept per currency: money in different currencies is never added together.
  const netByCurrency: Record<string, number> = {};
  let totalR = 0;
  let rCount = 0;
  for (const row of totalsRows) {
    if (typeof row.net === "number") netByCurrency[row.currency] = round((netByCurrency[row.currency] ?? 0) + row.net, 2);
    if (typeof row.r === "number") {
      totalR = round(totalR + row.r, 2);
      rCount += 1;
    }
  }

  const total = totalsRows.length;
  return {
    items: items as TradeListRow[],
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    totals: { count: total, netByCurrency, totalR: rCount ? totalR : null },
  };
}

/** Strategy and mistake-tag names per trade, for list rows and detail views. */
export async function loadTradeLabels(tradeIds: string[]): Promise<Record<string, { strategies: string[]; mistakes: string[] }>> {
  const out: Record<string, { strategies: string[]; mistakes: string[] }> = {};
  if (!tradeIds.length) return out;
  for (const id of tradeIds) out[id] = { strategies: [], mistakes: [] };
  const [strategies, tags] = await Promise.all([
    db()
      .select({ tradeId: schema.tjTradeStrategies.tradeId, name: schema.tjStrategies.name })
      .from(schema.tjTradeStrategies)
      .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
      .where(inArray(schema.tjTradeStrategies.tradeId, tradeIds))
      .orderBy(asc(schema.tjStrategies.name)),
    db()
      .select({ tradeId: schema.tjTradeTags.tradeId, name: schema.tjTags.name })
      .from(schema.tjTradeTags)
      .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
      .where(inArray(schema.tjTradeTags.tradeId, tradeIds))
      .orderBy(asc(schema.tjTags.name)),
  ]);
  for (const s of strategies) out[s.tradeId]?.strategies.push(s.name);
  for (const t of tags) out[t.tradeId]?.mistakes.push(t.name);
  return out;
}

export type TradeView = TradeDetail & {
  instrument: typeof schema.tjInstruments.$inferSelect;
  account: { id: string; nickname: string; currency: string; firmName: string | null };
  phaseName: string | null;
  strategies: { id: string; name: string; kind: string }[];
  mistakes: { id: string; name: string }[];
};

/** Everything the read view of one trade shows. */
export async function getTradeView(id: string): Promise<TradeView | null> {
  const detail = await getTradeDetail(id);
  if (!detail) return null;
  const t = detail.trade;
  const [[instrument], [account], phaseRows, strategies, mistakes] = await Promise.all([
    db().select().from(schema.tjInstruments).where(eq(schema.tjInstruments.id, t.instrumentId)).limit(1),
    db()
      .select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, currency: schema.tjAccounts.currency, firmName: schema.tjPropFirms.name })
      .from(schema.tjAccounts)
      .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
      .where(eq(schema.tjAccounts.id, t.accountId))
      .limit(1),
    t.phaseId ? db().select({ name: schema.tjAccountPhases.name }).from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.id, t.phaseId)).limit(1) : Promise.resolve([]),
    detail.strategyIds.length
      ? db()
          .select({ id: schema.tjStrategies.id, name: schema.tjStrategies.name, kind: schema.tjStrategies.kind })
          .from(schema.tjStrategies)
          .where(inArray(schema.tjStrategies.id, detail.strategyIds))
          .orderBy(asc(schema.tjStrategies.name))
      : Promise.resolve([]),
    detail.mistakeTagIds.length
      ? db().select({ id: schema.tjTags.id, name: schema.tjTags.name }).from(schema.tjTags).where(inArray(schema.tjTags.id, detail.mistakeTagIds)).orderBy(asc(schema.tjTags.name))
      : Promise.resolve([]),
  ]);
  if (!instrument || !account) return null;
  return { ...detail, instrument, account, phaseName: phaseRows[0]?.name ?? null, strategies, mistakes };
}
