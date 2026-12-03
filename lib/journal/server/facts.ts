import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { db, schema } from "@/db";
import { TAGS } from "@/lib/cache";
import type { AssetClass, Direction } from "../constants";
import type { TradeFact } from "../calc/metrics";

/**
 * The one query every statistic, calendar and review is built from, so all of
 * them agree under the same filters.
 *
 * Privacy: with `publishedOnly` (every public page), only trades whose own
 * publication is "published" are returned, and the account behind a trade is
 * masked unless that account is public (or partly public with the field
 * allowed). Private trades never reach a public aggregate.
 */

export type FactFilter = {
  assetClass?: AssetClass;
  accountIds?: string[];
  firmId?: string;
  phaseId?: string;
  instrumentId?: string;
  /** Trade date, inclusive (YYYY-MM-DD). */
  from?: string;
  to?: string;
  direction?: Direction;
  strategyId?: string;
  /** A second strategy/tag link a trade must also have (e.g. filter by strategy AND setup at once). */
  setupId?: string;
  session?: string;
  timeframe?: string;
  /** Trades whose entry-model list contains this exact entry model. */
  entryModel?: string;
  /** Trades whose confluence list contains this exact confluence. */
  confluence?: string;
  /** Only these trades, by id (e.g. the two trades a comparison picks). Combined with other filters. */
  ids?: string[];
  /** Include cancelled and open trades too (they never count in statistics). */
  includeAll?: boolean;
  publishedOnly?: boolean;
};

export type JournalTradeFact = TradeFact & {
  slug: string;
  assetClass: AssetClass;
  tradeDate: string;
  publication: string;
  instrumentId: string;
  marketType: string;
  accountNickname: string;
  accountVisibility: string;
  firmId: string | null;
  firmName: string | null;
  phaseName: string | null;
  setups: string[];
  /** Entry models and confluences on the trade (a trade can have several of each). */
  entryModels: string[];
  confluences: string[];
  analysisTimeframes: string[];
  quantity: number;
  leverage: number | null;
  entryPrice: number;
  exitPrice: number | null;
  executionRating: number | null;
  disciplineRating: number | null;
};

export const PRIVATE_ACCOUNT = "private";

export async function loadTradeFacts(filter: FactFilter = {}): Promise<JournalTradeFact[]> {
  const t = schema.tjTrades;
  // Soft-deleted trades never count anywhere (analytics, dashboard, calendar, reviews, rules).
  const where: SQL[] = [isNull(t.deletedAt)];
  if (filter.assetClass) where.push(eq(t.assetClass, filter.assetClass));
  if (filter.accountIds?.length) where.push(inArray(t.accountId, filter.accountIds));
  if (filter.phaseId) where.push(eq(t.phaseId, filter.phaseId));
  if (filter.instrumentId) where.push(eq(t.instrumentId, filter.instrumentId));
  if (filter.firmId) where.push(eq(schema.tjAccounts.firmId, filter.firmId));
  if (filter.from) where.push(gte(t.tradeDate, filter.from));
  if (filter.to) where.push(lte(t.tradeDate, filter.to));
  if (filter.direction) where.push(eq(t.direction, filter.direction));
  if (filter.session) where.push(eq(t.session, filter.session));
  if (filter.timeframe) where.push(eq(t.timeframe, filter.timeframe));
  // jsonb containment with a bound parameter: the list holds this exact value.
  if (filter.entryModel) where.push(sql`${t.entryModels} @> ${JSON.stringify([filter.entryModel])}::jsonb`);
  if (filter.confluence) where.push(sql`${t.confluences} @> ${JSON.stringify([filter.confluence])}::jsonb`);
  if (filter.ids?.length) where.push(inArray(t.id, filter.ids));
  if (!filter.includeAll) where.push(eq(t.status, "closed"));
  if (filter.publishedOnly) where.push(eq(t.publication, "published"));
  else where.push(inArray(t.publication, ["draft", "published"]));
  if (filter.strategyId) {
    where.push(
      inArray(
        t.id,
        db().select({ id: schema.tjTradeStrategies.tradeId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.strategyId, filter.strategyId)),
      ),
    );
  }
  if (filter.setupId) {
    where.push(
      inArray(
        t.id,
        db().select({ id: schema.tjTradeStrategies.tradeId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.strategyId, filter.setupId)),
      ),
    );
  }

  const rows = await db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      accountId: t.accountId,
      phaseId: t.phaseId,
      direction: t.direction,
      status: t.status,
      publication: t.publication,
      tradeDate: t.tradeDate,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      currency: t.currency,
      net: t.netPnl,
      gross: t.grossPnl,
      commission: t.commission,
      financing: t.financing,
      initialRisk: t.initialRisk,
      riskPct: t.riskPct,
      r: t.realizedR,
      plannedRr: t.plannedRr,
      session: t.session,
      timeframe: t.timeframe,
      entryModels: t.entryModels,
      confluences: t.confluences,
      analysisTimeframes: t.analysisTimeframes,
      planFollowed: t.planFollowed,
      followedRules: t.followedRules,
      emotion: t.emotionBefore,
      quantity: t.quantity,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      executionRating: t.executionRating,
      disciplineRating: t.disciplineRating,
      instrumentId: t.instrumentId,
      instrument: schema.tjInstruments.symbol,
      marketType: schema.tjInstruments.marketType,
      accountNickname: schema.tjAccounts.nickname,
      accountVisibility: schema.tjAccounts.visibility,
      publicFields: schema.tjAccounts.publicFields,
      firmId: schema.tjAccounts.firmId,
      firmName: schema.tjPropFirms.name,
      phaseName: schema.tjAccountPhases.name,
      pips: schema.tjForexDetails.pips,
      leverage: schema.tjCryptoDetails.leverage,
    })
    .from(t)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .leftJoin(schema.tjAccountPhases, eq(schema.tjAccountPhases.id, t.phaseId))
    .leftJoin(schema.tjForexDetails, eq(schema.tjForexDetails.tradeId, t.id))
    .leftJoin(schema.tjCryptoDetails, eq(schema.tjCryptoDetails.tradeId, t.id))
    .where(and(...where))
    .orderBy(asc(t.closedAt), asc(t.openedAt));

  const ids = rows.map((r) => r.id);
  const strategies = new Map<string, { strategies: string[]; setups: string[] }>();
  const mistakes = new Map<string, string[]>();
  if (ids.length) {
    const [strategyRows, tagRows] = await Promise.all([
      db()
        .select({ tradeId: schema.tjTradeStrategies.tradeId, name: schema.tjStrategies.name, kind: schema.tjStrategies.kind })
        .from(schema.tjTradeStrategies)
        .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
        .where(inArray(schema.tjTradeStrategies.tradeId, ids)),
      db()
        .select({ tradeId: schema.tjTradeTags.tradeId, name: schema.tjTags.name, kind: schema.tjTags.kind })
        .from(schema.tjTradeTags)
        .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
        .where(inArray(schema.tjTradeTags.tradeId, ids)),
    ]);
    for (const s of strategyRows) {
      const entry = strategies.get(s.tradeId) ?? { strategies: [], setups: [] };
      (s.kind === "setup" ? entry.setups : entry.strategies).push(s.name);
      strategies.set(s.tradeId, entry);
    }
    for (const m of tagRows) {
      if (m.kind !== "mistake") continue;
      mistakes.set(m.tradeId, [...(mistakes.get(m.tradeId) ?? []), m.name]);
    }
  }

  return rows.map((r) => {
    const fields = r.publicFields ?? {};
    // A partly public account is named on its trades only when it shares its trades.
    const showAccount = !filter.publishedOnly || r.accountVisibility === "public" || (r.accountVisibility === "partial" && fields.trades === true);
    const showFirm = !filter.publishedOnly || r.accountVisibility === "public" || (showAccount && fields.firm === true);
    return {
      id: r.id,
      slug: r.slug,
      assetClass: r.assetClass,
      accountId: showAccount ? r.accountId : PRIVATE_ACCOUNT,
      phaseId: showAccount ? r.phaseId : null,
      instrument: r.instrument,
      instrumentId: r.instrumentId,
      marketType: r.marketType,
      direction: r.direction,
      status: r.status,
      publication: r.publication,
      tradeDate: r.tradeDate,
      openedAt: r.openedAt,
      closedAt: r.closedAt,
      currency: r.currency,
      net: r.net,
      gross: r.gross,
      commission: r.commission,
      financing: r.financing,
      initialRisk: r.initialRisk,
      riskPct: r.riskPct,
      r: r.r,
      plannedRr: r.plannedRr,
      pips: r.pips,
      session: r.session,
      timeframe: r.timeframe,
      entryModels: r.entryModels ?? [],
      confluences: r.confluences ?? [],
      analysisTimeframes: r.analysisTimeframes ?? [],
      planFollowed: r.planFollowed,
      followedRules: r.followedRules,
      emotion: r.emotion,
      strategies: strategies.get(r.id)?.strategies ?? [],
      setups: strategies.get(r.id)?.setups ?? [],
      mistakes: mistakes.get(r.id) ?? [],
      accountNickname: showAccount ? r.accountNickname : "Private account",
      accountVisibility: r.accountVisibility,
      firmId: showFirm ? r.firmId : null,
      firmName: showFirm ? r.firmName : null,
      phaseName: showAccount ? r.phaseName : null,
      quantity: r.quantity,
      leverage: r.leverage,
      entryPrice: r.entryPrice,
      exitPrice: r.exitPrice,
      executionRating: r.executionRating,
      disciplineRating: r.disciplineRating,
    };
  });
}

/** Published trades only, cached until the next journal change. For public pages. */
export async function getPublicTradeFacts(filter: Omit<FactFilter, "publishedOnly" | "includeAll"> = {}): Promise<JournalTradeFact[]> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadTradeFacts({ ...filter, publishedOnly: true });
}
