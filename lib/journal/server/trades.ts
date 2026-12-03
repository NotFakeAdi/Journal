import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db, schema, type Database } from "@/db";
import { FOREX_SESSIONS, type AssetClass, type Direction, type Publication, type TradeStatus } from "../constants";
import { blockingIssues, grossFromNet, round, type CalcIssue } from "../calc/common";
import { calculateCrypto, resolveCryptoFees, type CryptoSpec } from "../calc/crypto";
import { calculateForex, forexSpecFromInstrument, type ForexSpec } from "../calc/forex";
import { resolvePosition } from "../calc/fills";
import { forexSession, zonedParts } from "../calc/time";
import { JournalError, loadJournalSettings, uniqueSlug, type Tx } from "./common";
import { checkTradeTimes, cryptoTradeInputSchema, forexTradeInputSchema, resolveEntryModels, type CryptoTradeInput, type ForexTradeInput, type SizeInput } from "../trade-input";

/**
 * Trade persistence: one transaction per write. Every derived number (P&L,
 * risk, R, pips/pip value or fees/margin) is recomputed here from the stored
 * inputs with calculateForex/calculateCrypto — numbers sent by a client are
 * never trusted.
 *
 * Fills: with fills, the entry/exit/size are their averages (see
 * resolvePosition); a trade can be saved as closed only when its exit fills add
 * up to its entry fills. Fill fees are added on top of the entered commission
 * (Forex) or fees (Crypto), and the stored `commission` is that total, so
 * net = gross − commission + financing − other costs holds for every row.
 *
 * Any blocking calculation issue (see CalcIssue in calc/common.ts) refuses the
 * save with a JournalError on the issue's field.
 */

type AnyTx = Tx | Database;

/**
 * The trade-context lists and the size as typed (entry models, context
 * timeframes, confluences, sizeInput). Optional for older callers; a write
 * without them stores empty lists (and the legacy `entryModel` as a one-item list).
 */
type ContextKeys = "entryModels" | "analysisTimeframes" | "confluences" | "sizeInput";
export type ForexTradeWrite = Omit<ForexTradeInput, ContextKeys> & Partial<Pick<ForexTradeInput, ContextKeys>>;
export type CryptoTradeWrite = Omit<CryptoTradeInput, ContextKeys> & Partial<Pick<CryptoTradeInput, ContextKeys>>;

/**
 * Stored as typed. `sizeInput` is display-only: `quantity` stays the
 * authoritative size and nothing is ever computed from it.
 */
function contextColumns(input: ForexTradeWrite | CryptoTradeWrite) {
  const { entryModels, entryModel } = resolveEntryModels(input);
  const size: SizeInput | null = input.sizeInput ?? null;
  return {
    entryModel,
    entryModels,
    analysisTimeframes: [...(input.analysisTimeframes ?? [])],
    confluences: [...(input.confluences ?? [])],
    sizeInput: size ? { unit: size.unit, amount: size.amount, currency: size.currency, price: size.price } : null,
  };
}

async function loadAccount(tx: AnyTx, accountId: string, assetClass: AssetClass) {
  const [account] = await tx.select().from(schema.tjAccounts).where(eq(schema.tjAccounts.id, accountId)).limit(1);
  if (!account) throw new JournalError("Choose an account.", "accountId");
  if (account.assetClass !== assetClass) {
    throw new JournalError(`That account is for ${account.assetClass === "forex" ? "Forex" : "Crypto"}, not this asset class.`, "accountId");
  }
  return account;
}

function refuseBlockingIssues(issues: CalcIssue[], status: string) {
  const blocking = blockingIssues(issues, status);
  if (blocking.length) throw new JournalError(blocking[0].message, blocking[0].field);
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
  const [row] = await tx
    .select({ instrumentId: schema.tjTrades.instrumentId, deletedAt: schema.tjTrades.deletedAt })
    .from(schema.tjTrades)
    .where(eq(schema.tjTrades.id, tradeId))
    .limit(1);
  if (!row) throw new JournalError("That trade no longer exists.");
  if (row.deletedAt) throw new JournalError("This trade is in Recently deleted. Restore it before editing it.");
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

export async function createForexTrade(input: ForexTradeWrite): Promise<SaveResult> {
  return db().transaction(async (tx) => writeForexTrade(tx, null, input));
}

export async function updateForexTrade(id: string, input: ForexTradeWrite): Promise<SaveResult> {
  return db().transaction(async (tx) => writeForexTrade(tx, id, input));
}

async function writeForexTrade(tx: Tx, existingId: string | null, input: ForexTradeWrite): Promise<SaveResult> {
  const timeIssues = checkTradeTimes(input);
  if (timeIssues.length) throw new JournalError(timeIssues[0].message, timeIssues[0].field);

  const account = await loadAccount(tx, input.accountId, "forex");
  await loadPhase(tx, input.phaseId, input.accountId);
  const instrument = await loadForexInstrument(tx, input.instrumentId, await currentInstrumentId(tx, existingId));
  await resolveStrategyAndTagLinks(tx, input.strategyIds, input.mistakeTagIds);

  const settings = await loadJournalSettings();
  const spec: ForexSpec = forexSpecFromInstrument(instrument);

  const position = resolvePosition({
    status: input.status,
    entry: input.entryPrice,
    exit: input.exitPrice ?? null,
    quantity: input.quantity,
    fills: input.fills,
    contractType: "linear",
    quantityPrecision: instrument.quantityPrecision,
  });
  const { entry, exit, quantity } = position;
  // Fill fees come on top of the entered commission.
  const commission = round(input.commission + position.fillFees, 8);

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
      commission,
      swap: input.swap,
      otherCosts: input.otherCosts,
      quoteToAccountRate: input.quoteToAccountRate,
      manualGross:
        input.pnlSource === "manual"
          ? input.manualGross
          : input.pnlSource === "manual_net" && typeof input.manualGross === "number"
            ? grossFromNet(input.manualGross, { commission, financing: input.swap, otherCosts: input.otherCosts })
            : null,
      manualRisk: input.riskBasis === "manual" ? input.manualRisk : null,
    },
    spec,
  );
  refuseBlockingIssues([...position.issues, ...calc.issues], input.status);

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
    commission,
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
    ...contextColumns(input),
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

export async function createCryptoTrade(input: CryptoTradeWrite): Promise<SaveResult> {
  return db().transaction(async (tx) => writeCryptoTrade(tx, null, input));
}

export async function updateCryptoTrade(id: string, input: CryptoTradeWrite): Promise<SaveResult> {
  return db().transaction(async (tx) => writeCryptoTrade(tx, id, input));
}

async function writeCryptoTrade(tx: Tx, existingId: string | null, input: CryptoTradeWrite): Promise<SaveResult> {
  const timeIssues = checkTradeTimes(input);
  if (timeIssues.length) throw new JournalError(timeIssues[0].message, timeIssues[0].field);

  const account = await loadAccount(tx, input.accountId, "crypto");
  await loadPhase(tx, input.phaseId, input.accountId);
  const instrument = await loadCryptoInstrument(tx, input.instrumentId, await currentInstrumentId(tx, existingId));
  await resolveStrategyAndTagLinks(tx, input.strategyIds, input.mistakeTagIds);

  const settings = await loadJournalSettings();
  let contractSize = input.contractSize && input.contractSize > 0 ? input.contractSize : instrument.contractSize;
  if (existingId && input.status === "open" && contractSize !== instrument.contractSize) {
    // The edit form sends back the trade's stored contract-size snapshot. An open
    // trade whose snapshot is unchanged follows the instrument's current spec, so a
    // corrected instrument fixes the trade on its next save. A different value typed
    // on the trade is an explicit override and is kept. Closed trades keep theirs.
    const [stored] = await tx.select({ contractSize: schema.tjCryptoDetails.contractSize }).from(schema.tjCryptoDetails).where(eq(schema.tjCryptoDetails.tradeId, existingId)).limit(1);
    if (stored && stored.contractSize === contractSize) contractSize = instrument.contractSize;
  }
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

  const position = resolvePosition({
    status: input.status,
    entry: input.entryPrice,
    exit: input.exitPrice ?? null,
    quantity: input.quantity,
    fills: input.fills,
    contractType: spec.contractType,
    quantityPrecision: instrument.quantityPrecision,
  });
  const { entry, exit, quantity } = position;

  // Entered (or rate-estimated) fees plus the fills' own fees; see resolveCryptoFees.
  const fees = resolveCryptoFees(spec, { ...input, fillFees: position.fillFees }, account.currency, entry, exit, quantity);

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
      fees: fees.total,
      entryLiquidity: input.entryLiquidity,
      exitLiquidity: input.exitLiquidity,
      funding: input.funding,
      otherCosts: input.otherCosts,
      settlementToAccountRate: input.settlementToAccountRate,
      manualGross:
        input.pnlSource === "manual"
          ? input.manualGross
          : input.pnlSource === "manual_net" && typeof input.manualGross === "number"
            ? grossFromNet(input.manualGross, { commission: fees.total, financing: input.funding, otherCosts: input.otherCosts })
            : null,
      manualRisk: input.riskBasis === "manual" ? input.manualRisk : null,
    },
    spec,
  );
  refuseBlockingIssues([...position.issues, ...fees.issues, ...calc.issues], input.status);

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
    ...contextColumns(input),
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
    const [source] = await tx.select().from(schema.tjTrades).where(and(eq(schema.tjTrades.id, id), isNull(schema.tjTrades.deletedAt))).limit(1);
    if (!source) throw new JournalError("That trade no longer exists.");
    // One connection inside a transaction: read one after another.
    const strategies = await tx.select({ strategyId: schema.tjTradeStrategies.strategyId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.tradeId, id));
    const tags = await tx.select({ tagId: schema.tjTradeTags.tagId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, id));
    const media = await tx.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, id));
    const executions = await tx.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, id));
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
      deletedAt: _deleted,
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
  const [trade] = await db()
    .select({ publication: schema.tjTrades.publication })
    .from(schema.tjTrades)
    .where(and(eq(schema.tjTrades.id, id), isNull(schema.tjTrades.deletedAt)))
    .limit(1);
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

/* ------------------------- Soft delete and undo --------------------------- */

/**
 * Trades are soft-deleted: `deleted_at` is set and every read excludes the
 * row (facts, lists, detail, search, export, shares). Everything attached to
 * the trade (fills, details, screenshot links, strategy and tag links) stays
 * in place, so restoring brings it all back exactly. A permanent delete is
 * only possible from Recently deleted.
 */
export type DeletedTradeInfo = { id: string; slug: string; assetClass: AssetClass; label: string };

async function tradeLabel(tx: AnyTx, id: string): Promise<DeletedTradeInfo | null> {
  const [row] = await tx
    .select({ id: schema.tjTrades.id, slug: schema.tjTrades.slug, assetClass: schema.tjTrades.assetClass, direction: schema.tjTrades.direction, tradeDate: schema.tjTrades.tradeDate, symbol: schema.tjInstruments.symbol })
    .from(schema.tjTrades)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, schema.tjTrades.instrumentId))
    .where(eq(schema.tjTrades.id, id))
    .limit(1);
  return row ? { id: row.id, slug: row.slug, assetClass: row.assetClass, label: `${row.symbol} ${row.direction} on ${row.tradeDate}` } : null;
}

/** Moves a trade to Recently deleted. */
export async function deleteTrade(id: string): Promise<DeletedTradeInfo> {
  const res = await db()
    .update(schema.tjTrades)
    .set({ deletedAt: new Date() })
    .where(and(eq(schema.tjTrades.id, id), isNull(schema.tjTrades.deletedAt)))
    .returning({ id: schema.tjTrades.id });
  if (!res.length) throw new JournalError("That trade no longer exists.");
  return (await tradeLabel(db(), id))!;
}

/** Undo a delete: the trade comes back with everything attached to it. */
export async function restoreTrade(id: string): Promise<DeletedTradeInfo> {
  const res = await db()
    .update(schema.tjTrades)
    .set({ deletedAt: null })
    .where(and(eq(schema.tjTrades.id, id), isNotNull(schema.tjTrades.deletedAt)))
    .returning({ id: schema.tjTrades.id });
  if (!res.length) throw new JournalError("That trade isn't in Recently deleted any more (it was restored or deleted permanently).");
  return (await tradeLabel(db(), id))!;
}

export type PermanentDeleteResult = DeletedTradeInfo & { mediaRemoved: number; mediaKept: number };

/**
 * Deletes a trade that is already in Recently deleted, for good: the trade,
 * its fills, details and links go; an image it used is removed too, but only
 * when nothing else (another trade, a firm logo, a receipt, a strategy, a
 * daily journal) still refers to it. The image bytes are removed from storage
 * after the database change has committed.
 */
export async function permanentlyDeleteTrade(id: string): Promise<PermanentDeleteResult> {
  const { info, removed, kept } = await db().transaction(async (tx) => {
    const [row] = await tx.select({ deletedAt: schema.tjTrades.deletedAt }).from(schema.tjTrades).where(eq(schema.tjTrades.id, id)).limit(1);
    if (!row) throw new JournalError("That trade no longer exists.");
    if (!row.deletedAt) throw new JournalError("Only a trade in Recently deleted can be deleted permanently. Delete it first.");
    const info = (await tradeLabel(tx, id))!;
    const links = await tx.select({ mediaId: schema.tjTradeMedia.mediaId }).from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, id));
    // Cascades remove details, fills, screenshot/strategy/tag links.
    await tx.delete(schema.tjTrades).where(eq(schema.tjTrades.id, id));
    const removed: { id: string; storageKey: string }[] = [];
    let kept = 0;
    for (const mediaId of new Set(links.map((l) => l.mediaId))) {
      if (await mediaStillUsed(tx, mediaId)) {
        kept += 1;
        continue;
      }
      const [m] = await tx.delete(schema.media).where(eq(schema.media.id, mediaId)).returning({ id: schema.media.id, storageKey: schema.media.storageKey });
      if (m) removed.push(m);
    }
    return { info, removed, kept };
  });
  if (removed.length) {
    const { storage } = await import("@/lib/storage");
    for (const m of removed) await storage().delete(m.storageKey).catch(() => {});
  }
  return { ...info, mediaRemoved: removed.length, mediaKept: kept };
}

/** Whether anything other than the trade being removed still refers to an image. */
async function mediaStillUsed(tx: AnyTx, mediaId: string): Promise<boolean> {
  const list = JSON.stringify([mediaId]);
  const res = await tx.execute<{ used: boolean }>(sql`select (
    exists (select 1 from ${schema.tjTradeMedia} where ${schema.tjTradeMedia.mediaId} = ${mediaId})
    or exists (select 1 from ${schema.tjPropFirms} where ${schema.tjPropFirms.logoId} = ${mediaId})
    or exists (select 1 from ${schema.tjTransactions} where ${schema.tjTransactions.receiptId} = ${mediaId})
    or exists (select 1 from ${schema.tjStrategies} where ${schema.tjStrategies.referenceMedia} @> ${list}::jsonb)
    or exists (select 1 from ${schema.tjDailyJournals} where ${schema.tjDailyJournals.media} @> ${list}::jsonb)
  ) as used`);
  return !!res.rows[0]?.used;
}

export type DeletedTradeRow = {
  id: string;
  slug: string;
  assetClass: AssetClass;
  tradeDate: string;
  direction: Direction;
  status: string;
  instrumentSymbol: string;
  accountNickname: string;
  currency: string;
  netPnl: number | null;
  realizedR: number | null;
  deletedAt: Date;
};

/** Recently deleted trades, newest deletion first. */
export async function listDeletedTrades(): Promise<DeletedTradeRow[]> {
  const t = schema.tjTrades;
  const rows = await db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      tradeDate: t.tradeDate,
      direction: t.direction,
      status: t.status,
      instrumentSymbol: schema.tjInstruments.symbol,
      accountNickname: schema.tjAccounts.nickname,
      currency: t.currency,
      netPnl: t.netPnl,
      realizedR: t.realizedR,
      deletedAt: t.deletedAt,
    })
    .from(t)
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .where(isNotNull(t.deletedAt))
    .orderBy(desc(t.deletedAt), desc(t.id));
  return rows as DeletedTradeRow[];
}

export async function countDeletedTrades(): Promise<number> {
  const [row] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.tjTrades).where(isNotNull(schema.tjTrades.deletedAt));
  return Number(row?.n ?? 0);
}

/** Permanently deletes every trade that has been in Recently deleted for longer than `days` days (through permanentlyDeleteTrade). */
export async function purgeDeletedTrades(days = 30, now: Date = new Date()): Promise<{ purged: number; mediaRemoved: number }> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const old = await db().select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(and(isNotNull(schema.tjTrades.deletedAt), lt(schema.tjTrades.deletedAt, cutoff)));
  let mediaRemoved = 0;
  for (const { id } of old) mediaRemoved += (await permanentlyDeleteTrade(id)).mediaRemoved;
  return { purged: old.length, mediaRemoved };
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

export async function getTradeDetail(id: string, tx?: Tx): Promise<TradeDetail | null> {
  const q: AnyTx = tx ?? db();
  const [trade] = await q.select().from(schema.tjTrades).where(and(eq(schema.tjTrades.id, id), isNull(schema.tjTrades.deletedAt))).limit(1);
  if (!trade) return null;
  const reads = [
    () => (trade.assetClass === "forex" ? q.select().from(schema.tjForexDetails).where(eq(schema.tjForexDetails.tradeId, id)).limit(1) : Promise.resolve([])),
    () => (trade.assetClass === "crypto" ? q.select().from(schema.tjCryptoDetails).where(eq(schema.tjCryptoDetails.tradeId, id)).limit(1) : Promise.resolve([])),
    () => q.select().from(schema.tjTradeExecutions).where(eq(schema.tjTradeExecutions.tradeId, id)).orderBy(asc(schema.tjTradeExecutions.executedAt)),
    () => q.select().from(schema.tjTradeMedia).where(eq(schema.tjTradeMedia.tradeId, id)).orderBy(asc(schema.tjTradeMedia.position)),
    () => q.select({ strategyId: schema.tjTradeStrategies.strategyId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.tradeId, id)),
    () => q.select({ tagId: schema.tjTradeTags.tagId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tradeId, id)),
  ] as const;
  // Inside a transaction (one connection) the reads run one after another; otherwise in parallel.
  const results: unknown[] = [];
  if (tx) for (const read of reads) results.push(await read());
  else results.push(...(await Promise.all(reads.map((read) => read()))));
  const [forexRows, cryptoRows, executions, media, strategies, tags] = results as [
    (typeof schema.tjForexDetails.$inferSelect)[],
    (typeof schema.tjCryptoDetails.$inferSelect)[],
    (typeof schema.tjTradeExecutions.$inferSelect)[],
    (typeof schema.tjTradeMedia.$inferSelect)[],
    { strategyId: string }[],
    { tagId: string }[],
  ];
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
  /** Trades whose entry-model list contains this exact entry model. */
  entryModel?: string;
  /** Trades whose confluence list contains this exact confluence. */
  confluence?: string;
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
  entryModels: string[];
  analysisTimeframes: string[];
  confluences: string[];
  sizeInput: SizeInput | null;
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

/** `column @> '["value"]'`: the jsonb list contains this exact value. The value is a bound parameter. */
export function jsonbContains(column: AnyColumn, value: string): SQL {
  return sql`${column} @> ${JSON.stringify([value])}::jsonb`;
}

/** Any element of a jsonb text list matches an ILIKE pattern (a bound parameter; the caller escapes it). */
export function jsonbAnyIlike(column: AnyColumn, pattern: string): SQL {
  return sql`exists (select 1 from jsonb_array_elements_text(${column}) as elem(v) where elem.v ilike ${pattern})`;
}

function buildTradeWhere(filter: TradeListFilter): SQL[] {
  const t = schema.tjTrades;
  // Soft-deleted trades are never listed (see listDeletedTrades).
  const where: SQL[] = [isNull(t.deletedAt)];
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
  if (filter.entryModel) where.push(jsonbContains(t.entryModels, filter.entryModel));
  if (filter.confluence) where.push(jsonbContains(t.confluences, filter.confluence));
  if (filter.q) {
    const term = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      or(
        ilike(t.notes, term),
        ilike(t.lesson, term),
        ilike(t.thesis, term),
        ilike(t.entryReason, term),
        ilike(t.exitReason, term),
        ilike(t.entryModel, term),
        jsonbAnyIlike(t.entryModels, term),
        jsonbAnyIlike(t.confluences, term),
      )!,
    );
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
      entryModels: t.entryModels,
      analysisTimeframes: t.analysisTimeframes,
      confluences: t.confluences,
      sizeInput: t.sizeInput,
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
  // Summed unrounded, rounded once at the end (rounding each step drifts).
  const rawNet: Record<string, number> = {};
  let rawR = 0;
  let rCount = 0;
  for (const row of totalsRows) {
    if (typeof row.net === "number") rawNet[row.currency] = (rawNet[row.currency] ?? 0) + row.net;
    if (typeof row.r === "number") {
      rawR += row.r;
      rCount += 1;
    }
  }
  const netByCurrency: Record<string, number> = Object.fromEntries(Object.entries(rawNet).map(([c, v]) => [c, round(v, 2)]));
  const totalR = round(rawR, 2);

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

/* ------------------------- Instrument recalculation ------------------------ */

/** The trade's stored inputs, as the edit form would send them back (fill fees taken back out of the commission). */
function baseInputFromDetail(detail: TradeDetail) {
  const t = detail.trade;
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    accountId: t.accountId,
    phaseId: t.phaseId,
    direction: t.direction,
    status: t.status,
    tradeDate: t.tradeDate,
    openedAt: t.openedAt.toISOString(),
    closedAt: iso(t.closedAt),
    entryPrice: t.entryPrice,
    exitPrice: t.exitPrice,
    stopLoss: t.stopLoss,
    takeProfit: t.takeProfit,
    quantity: t.quantity,
    riskBasis: t.riskBasis,
    manualRisk: t.riskBasis === "manual" ? t.initialRisk : null,
    balanceAtEntry: t.balanceAtEntry,
    otherCosts: t.otherCosts,
    pnlSource: t.pnlSource,
    manualGross: t.pnlSource === "manual" ? t.grossPnl : t.pnlSource === "manual_net" ? t.netPnl : null,
    timeframe: t.timeframe,
    marketBias: t.marketBias,
    entryModel: t.entryModel,
    entryModels: t.entryModels,
    analysisTimeframes: t.analysisTimeframes,
    confluences: t.confluences,
    sizeInput: t.sizeInput,
    strategyIds: detail.strategyIds,
    planFollowed: t.planFollowed,
    followedRules: t.followedRules,
    emotionBefore: t.emotionBefore,
    emotionDuring: t.emotionDuring,
    emotionAfter: t.emotionAfter,
    executionRating: t.executionRating,
    disciplineRating: t.disciplineRating,
    mistakeTagIds: detail.mistakeTagIds,
    thesis: t.thesis,
    entryReason: t.entryReason,
    exitReason: t.exitReason,
    notes: t.notes,
    lesson: t.lesson,
    privateNotes: t.privateNotes,
    mae: t.mae,
    mfe: t.mfe,
    media: detail.media.map((m) => ({ mediaId: m.mediaId, kind: m.kind, caption: m.caption, position: m.position })),
    fills: detail.executions.map((e) => ({ side: e.side, executedAt: e.executedAt.toISOString(), price: e.price, quantity: e.quantity, fee: e.fee, note: e.note })),
  };
}

function fillFeesOf(detail: TradeDetail): number {
  return detail.executions.reduce((sum, e) => sum + (Number.isFinite(e.fee) ? e.fee : 0), 0);
}

/** A stored trade's inputs, re-validated, ready for writeForexTrade. */
export function forexInputFromDetail(detail: TradeDetail): ForexTradeInput {
  const t = detail.trade;
  const session = (FOREX_SESSIONS as readonly string[]).includes(t.session ?? "") ? t.session : "auto";
  const parsed = forexTradeInputSchema.safeParse({
    ...baseInputFromDetail(detail),
    commission: Math.max(0, round(t.commission - fillFeesOf(detail), 8)),
    instrumentId: t.instrumentId,
    session,
    swap: t.financing,
    quoteToAccountRate: detail.forex?.quoteToAccountRate ?? null,
  });
  if (!parsed.success) throw new JournalError(`Trade ${t.slug} can't be recalculated: ${parsed.error.issues[0]?.message ?? "its saved inputs don't pass validation"} Open and save it once by hand.`);
  return parsed.data;
}

/** A stored trade's inputs, re-validated, ready for writeCryptoTrade. Entered fees are kept as saved. */
export function cryptoInputFromDetail(detail: TradeDetail): CryptoTradeInput {
  const t = detail.trade;
  const c = detail.crypto;
  const parsed = cryptoTradeInputSchema.safeParse({
    ...baseInputFromDetail(detail),
    commission: 0,
    instrumentId: t.instrumentId,
    contractSize: c?.contractSize ?? null,
    leverage: c?.leverage ?? null,
    liquidationPrice: c?.liquidationPrice ?? null,
    fees: null,
    makerFees: c?.makerFees ?? null,
    takerFees: c?.takerFees ?? null,
    funding: c?.fundingFees ?? t.financing,
    settlementToAccountRate: c?.settlementToAccountRate ?? null,
  });
  if (!parsed.success) throw new JournalError(`Trade ${t.slug} can't be recalculated: ${parsed.error.issues[0]?.message ?? "its saved inputs don't pass validation"} Open and save it once by hand.`);
  return parsed.data;
}

/** The figures a contract-size change can move, to tell whether a recalculation changed a trade. */
function recalcFingerprint(detail: TradeDetail | null): string {
  if (!detail) return "";
  const t = detail.trade;
  return JSON.stringify([
    t.quantity,
    t.initialRisk,
    t.riskPct,
    t.plannedRr,
    t.commission,
    t.grossPnl,
    t.netPnl,
    t.realizedR,
    detail.crypto?.contractSize ?? null,
    detail.crypto?.marginUsed ?? null,
    detail.forex?.contractSize ?? null,
    detail.forex?.pipSize ?? null,
    detail.forex?.pipValue ?? null,
  ]);
}

/** rederivedFromValue: open trades sized in the quote currency whose unit count was recomputed to keep the same position value. */
export type RecalculateResult = { symbol: string; contractSize: number; openTrades: number; changed: number; closedUntouched: number; rederivedFromValue: number };

/**
 * Re-saves every OPEN trade of one instrument through the normal write path
 * (writeForexTrade / writeCryptoTrade), with the instrument's current contract
 * size, in one transaction: risk, risk %, planned R:R and margin follow the
 * new spec; fees already saved on the trade are kept as they are (never
 * re-estimated). Closed and cancelled trades are never touched: their figures
 * stay as saved, and how many were left alone is reported.
 */
export async function recalculateOpenTradesForInstrument(instrumentId: string): Promise<RecalculateResult> {
  return db().transaction(async (tx) => {
    const [instrument] = await tx.select().from(schema.tjInstruments).where(eq(schema.tjInstruments.id, instrumentId)).limit(1);
    if (!instrument) throw new JournalError("That instrument no longer exists.");
    const t = schema.tjTrades;
    const open = await tx.select({ id: t.id }).from(t).where(and(eq(t.instrumentId, instrumentId), eq(t.status, "open"), isNull(t.deletedAt))).orderBy(asc(t.openedAt));
    const others = await tx.select({ id: t.id }).from(t).where(and(eq(t.instrumentId, instrumentId), ne(t.status, "open"), isNull(t.deletedAt)));

    let changed = 0;
    let rederived = 0;
    for (const { id } of open) {
      const before = await getTradeDetail(id, tx);
      if (!before) continue;
      if (before.trade.assetClass === "crypto") {
        const input = { ...cryptoInputFromDetail(before), contractSize: instrument.contractSize };
        // A size typed as a value (e.g. 654.91 USD) means that value: re-derive the unit count for the
        // new contract size so the position stays the same. A size typed in units (coins/contracts) is
        // kept as typed. Trades sized by fills keep their fills (re-save them by hand if needed).
        const typed = before.trade.sizeInput;
        if (typed?.unit === "quote" && typed.amount > 0 && before.executions.length === 0 && instrument.contractSize > 0) {
          const inverse = before.crypto?.contractType === "inverse";
          const units = inverse ? typed.amount / instrument.contractSize : typed.price > 0 ? typed.amount / (typed.price * instrument.contractSize) : null;
          if (units !== null && Number.isFinite(units) && units > 0) {
            input.quantity = round(units, instrument.quantityPrecision ?? 8);
            rederived += 1;
          }
        }
        // Sized from a risk amount: risk scales with units × contract size, so scale the units by
        // old ÷ new contract size (rounded down) to keep the same risk at the same stop.
        const oldSize = before.crypto?.contractSize ?? null;
        if (typed?.unit === "risk" && before.executions.length === 0 && oldSize && oldSize > 0 && instrument.contractSize > 0 && oldSize !== instrument.contractSize) {
          const places = Math.max(0, Math.min(12, instrument.quantityPrecision ?? 8));
          const units = Math.floor((before.trade.quantity * oldSize) / instrument.contractSize * 10 ** places + 1e-9) / 10 ** places;
          if (units > 0) {
            input.quantity = units;
            rederived += 1;
          }
        }
        await writeCryptoTrade(tx, id, input);
      } else {
        await writeForexTrade(tx, id, forexInputFromDetail(before));
      }
      const after = await getTradeDetail(id, tx);
      if (recalcFingerprint(before) !== recalcFingerprint(after)) changed += 1;
    }
    return { symbol: instrument.symbol, contractSize: instrument.contractSize, openTrades: open.length, changed, closedUntouched: others.length, rederivedFromValue: rederived };
  });
}
