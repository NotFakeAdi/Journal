import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";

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
};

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

  return {
    accounts: accounts.map((a) => ({ ...a, phases: phases.filter((p) => p.accountId === a.id).map(({ id, name, status, position }) => ({ id, name, status, position })) })),
    instruments,
    strategies,
    mistakeTags,
  };
}
