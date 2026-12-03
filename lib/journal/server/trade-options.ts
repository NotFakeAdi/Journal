import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { EMOTION_SUGGESTIONS, ENTRY_MODEL_SUGGESTIONS, MARKET_BIAS_SUGGESTIONS, type AssetClass } from "../constants";

/**
 * Dropdown data for the trade forms: accounts (with phases) for the asset
 * class, active instruments, compatible active strategies/setups, and
 * active mistake tags. Read-only; account management itself belongs to the
 * Accounts engineer.
 */

export type TradeAccountOption = {
  id: string;
  nickname: string;
  currency: string;
  status: string;
  firmName: string | null;
  recordedBalance: number | null;
  startingBalance: number;
  phases: { id: string; name: string; status: string; position: number }[];
};

export type TradeOptions = {
  accounts: TradeAccountOption[];
  instruments: (typeof schema.tjInstruments.$inferSelect)[];
  strategies: { id: string; kind: string; name: string }[];
  mistakeTags: { id: string; name: string }[];
  /** What the last trade of this asset class used, so a new trade starts there. */
  defaults: { accountId: string | null; instrumentId: string | null };
  /** Words you've used before (plus your setup names), offered as suggestions only. */
  vocabulary: { entryModels: string[]; marketBias: string[]; emotions: string[]; confluences: string[] };
};

/**
 * Every distinct entry model or confluence saved on a trade (optionally of one
 * asset class), alphabetically — for suggestions and filter dropdowns.
 */
export async function usedLabels(list: "entryModels" | "confluences", assetClass?: AssetClass, limit = 500): Promise<string[]> {
  const t = schema.tjTrades;
  const column = list === "entryModels" ? t.entryModels : t.confluences;
  const where = assetClass ? sql`where ${t.deletedAt} is null and ${t.assetClass} = ${assetClass}` : sql`where ${t.deletedAt} is null`;
  const res = await db().execute<{ v: string }>(
    sql`select distinct elem.v as v from ${t} cross join lateral jsonb_array_elements_text(${column}) as elem(v) ${where} order by 1 limit ${limit}`,
  );
  return res.rows.map((r) => r.v.trim()).filter(Boolean);
}

async function usedValues(key: "entryModel" | "marketBias" | "emotionBefore" | "emotionDuring" | "emotionAfter"): Promise<string[]> {
  const column = schema.tjTrades[key];
  const rows = await db().selectDistinct({ v: column }).from(schema.tjTrades).where(and(ne(column, ""), isNull(schema.tjTrades.deletedAt))).limit(200);
  return rows.map((r) => r.v.trim()).filter(Boolean);
}

function mergeWords(...lists: readonly (readonly string[])[]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) for (const w of list) if (!seen.has(w.toLowerCase())) seen.set(w.toLowerCase(), w);
  return [...seen.values()];
}

export async function loadTradeOptions(assetClass: AssetClass): Promise<TradeOptions> {
  const accounts = await db()
    .select({
      id: schema.tjAccounts.id,
      nickname: schema.tjAccounts.nickname,
      currency: schema.tjAccounts.currency,
      status: schema.tjAccounts.status,
      firmName: schema.tjPropFirms.name,
      recordedBalance: schema.tjAccounts.recordedBalance,
      startingBalance: schema.tjAccounts.startingBalance,
    })
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(eq(schema.tjAccounts.assetClass, assetClass))
    .orderBy(asc(schema.tjAccounts.nickname));

  const accountIds = accounts.map((a) => a.id);
  const phases = accountIds.length
    ? await db()
        .select({ id: schema.tjAccountPhases.id, accountId: schema.tjAccountPhases.accountId, name: schema.tjAccountPhases.name, status: schema.tjAccountPhases.status, position: schema.tjAccountPhases.position })
        .from(schema.tjAccountPhases)
        .where(inArray(schema.tjAccountPhases.accountId, accountIds))
        .orderBy(asc(schema.tjAccountPhases.position))
    : [];

  const instruments = await db()
    .select()
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, assetClass), eq(schema.tjInstruments.active, true)))
    .orderBy(asc(schema.tjInstruments.symbol));

  const allStrategies = await db()
    .select({ id: schema.tjStrategies.id, kind: schema.tjStrategies.kind, name: schema.tjStrategies.name, assetClasses: schema.tjStrategies.assetClasses })
    .from(schema.tjStrategies)
    .where(eq(schema.tjStrategies.active, true))
    .orderBy(asc(schema.tjStrategies.name));
  const strategies = allStrategies.filter((s) => s.assetClasses.includes(assetClass)).map(({ id, kind, name }) => ({ id, kind, name }));

  const mistakeTags = await db()
    .select({ id: schema.tjTags.id, name: schema.tjTags.name })
    .from(schema.tjTags)
    .where(and(eq(schema.tjTags.kind, "mistake"), eq(schema.tjTags.active, true)))
    .orderBy(asc(schema.tjTags.name));

  const [last] = await db()
    .select({ accountId: schema.tjTrades.accountId, instrumentId: schema.tjTrades.instrumentId })
    .from(schema.tjTrades)
    .where(and(eq(schema.tjTrades.assetClass, assetClass), isNull(schema.tjTrades.deletedAt)))
    .orderBy(desc(schema.tjTrades.createdAt))
    .limit(1);

  const [entryModels, entryModelLists, confluences, biases, before, during, after] = await Promise.all([
    usedValues("entryModel"),
    usedLabels("entryModels"),
    usedLabels("confluences"),
    usedValues("marketBias"),
    usedValues("emotionBefore"),
    usedValues("emotionDuring"),
    usedValues("emotionAfter"),
  ]);
  const setupNames = allStrategies.filter((s) => s.kind === "setup" && s.assetClasses.includes(assetClass)).map((s) => s.name);

  const accountOptions = accounts.map((a) => ({ ...a, phases: phases.filter((p) => p.accountId === a.id).map(({ id, name, status, position }) => ({ id, name, status, position })) }));
  const openAccounts = accountOptions.filter((a) => !["archived", "cancelled", "breached", "failed", "expired"].includes(a.status));
  return {
    accounts: accountOptions,
    instruments,
    strategies,
    mistakeTags,
    defaults: {
      accountId: (last && accountOptions.some((a) => a.id === last.accountId) ? last.accountId : null) ?? openAccounts[0]?.id ?? accountOptions[0]?.id ?? null,
      instrumentId: last && instruments.some((i) => i.id === last.instrumentId) ? last.instrumentId : (instruments[0]?.id ?? null),
    },
    vocabulary: {
      entryModels: mergeWords(ENTRY_MODEL_SUGGESTIONS, setupNames, entryModelLists, entryModels),
      marketBias: mergeWords(MARKET_BIAS_SUGGESTIONS, biases),
      emotions: mergeWords(EMOTION_SUGGESTIONS, before, during, after),
      confluences: mergeWords(confluences),
    },
  };
}

export type TradeFilterOptions = {
  accounts: { id: string; nickname: string; assetClass: AssetClass }[];
  instruments: { id: string; symbol: string; assetClass: AssetClass }[];
  strategies: { id: string; name: string }[];
  mistakeTags: { id: string; name: string }[];
  entryModels: string[];
  confluences: string[];
};

/** Filter dropdowns for the combined trade history: everything, active or not (old trades still use them). */
export async function loadTradeFilterOptions(): Promise<TradeFilterOptions> {
  const [accounts, instruments, strategies, mistakeTags, entryModels, confluences] = await Promise.all([
    db()
      .select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, assetClass: schema.tjAccounts.assetClass })
      .from(schema.tjAccounts)
      .orderBy(asc(schema.tjAccounts.nickname)),
    db()
      .select({ id: schema.tjInstruments.id, symbol: schema.tjInstruments.symbol, assetClass: schema.tjInstruments.assetClass })
      .from(schema.tjInstruments)
      .orderBy(asc(schema.tjInstruments.symbol)),
    db().select({ id: schema.tjStrategies.id, name: schema.tjStrategies.name }).from(schema.tjStrategies).orderBy(asc(schema.tjStrategies.name)),
    db()
      .select({ id: schema.tjTags.id, name: schema.tjTags.name })
      .from(schema.tjTags)
      .where(eq(schema.tjTags.kind, "mistake"))
      .orderBy(asc(schema.tjTags.name)),
    usedLabels("entryModels"),
    usedLabels("confluences"),
  ]);
  return { accounts, instruments, strategies, mistakeTags, entryModels, confluences };
}
