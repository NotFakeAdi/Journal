import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AssetClass } from "../constants";
import { round } from "../calc/common";
import { summarize } from "../calc/metrics";
import { JournalError, uniqueSlug } from "./common";
import { loadTradeFacts } from "./facts";

/** Strategies & setups (tj_strategies): CRUD plus per-row performance stats. Renaming never alters trades (links are by id). */

export type StrategyInput = {
  kind: "strategy" | "setup";
  name: string;
  description: string;
  assetClasses: AssetClass[];
  entryRules: string;
  checklist: string[];
  timeframe: string;
  session: string;
  referenceMedia: string[];
  notes: string;
  active: boolean;
};

export async function listStrategies(kind?: "strategy" | "setup") {
  const rows = kind
    ? await db().select().from(schema.tjStrategies).where(eq(schema.tjStrategies.kind, kind)).orderBy(asc(schema.tjStrategies.name))
    : await db().select().from(schema.tjStrategies).orderBy(asc(schema.tjStrategies.name));
  return rows;
}

export type StrategyStats = {
  trades: number;
  winRate: number | null;
  netByCurrency: Record<string, number>;
  averageR: number | null;
  profitFactor: number | null;
  bestSession: string | null;
  mostCommonMistake: string | null;
};

export async function strategyStats(strategyId: string): Promise<StrategyStats> {
  const facts = await loadTradeFacts({ strategyId, includeAll: false });
  const overall = summarize(facts);
  const netByCurrency: Record<string, number> = {};
  for (const f of facts) {
    if (typeof f.net === "number") netByCurrency[f.currency] = round((netByCurrency[f.currency] ?? 0) + f.net, 2);
  }
  const bySession = new Map<string, number>();
  for (const f of facts) {
    if (!f.session || typeof f.net !== "number") continue;
    bySession.set(f.session, round((bySession.get(f.session) ?? 0) + f.net, 2));
  }
  const bestSession = [...bySession.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const mistakeCounts = new Map<string, number>();
  for (const f of facts) for (const m of f.mistakes ?? []) mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
  const mostCommonMistake = [...mistakeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    trades: overall.trades,
    winRate: overall.winRate,
    netByCurrency,
    averageR: overall.averageR,
    profitFactor: overall.profitFactor,
    bestSession,
    mostCommonMistake,
  };
}

export async function createStrategy(input: StrategyInput) {
  const slug = await uniqueSlug(
    input.name,
    async (candidate) =>
      !!(await db().select({ id: schema.tjStrategies.id }).from(schema.tjStrategies).where(eq(schema.tjStrategies.slug, candidate)).limit(1)).length,
    input.kind,
  );
  const [row] = await db()
    .insert(schema.tjStrategies)
    .values({ ...input, slug })
    .returning();
  return row;
}

export async function updateStrategy(id: string, input: StrategyInput) {
  const [existing] = await db().select({ slug: schema.tjStrategies.slug, kind: schema.tjStrategies.kind }).from(schema.tjStrategies).where(eq(schema.tjStrategies.id, id)).limit(1);
  if (!existing) throw new JournalError("That strategy no longer exists.");
  const [row] = await db()
    .update(schema.tjStrategies)
    .set(input)
    .where(eq(schema.tjStrategies.id, id))
    .returning();
  return row;
}

export async function setStrategyActive(id: string, active: boolean) {
  await db().update(schema.tjStrategies).set({ active }).where(eq(schema.tjStrategies.id, id));
}

export async function deleteStrategy(id: string) {
  const [used] = await db().select({ tradeId: schema.tjTradeStrategies.tradeId }).from(schema.tjTradeStrategies).where(eq(schema.tjTradeStrategies.strategyId, id)).limit(1);
  if (used) throw new JournalError("This strategy is used by at least one trade. Deactivate it instead.");
  await db().delete(schema.tjStrategies).where(eq(schema.tjStrategies.id, id));
}
