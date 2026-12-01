import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { slugify } from "@/lib/slug";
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

/**
 * Common ICT/SMC setups, offered as a one-click starting point. Nothing is
 * seeded automatically — this only runs when the owner asks for it, inserts
 * editable rows (kind "setup"), and never touches or duplicates one that
 * already exists (matched by slug).
 */
const ICT_SMC_SETUPS: { name: string; description: string }[] = [
  { name: "Liquidity sweep", description: "Price runs a resting pool of liquidity (equal highs/lows, old high/low) before reversing." },
  { name: "MSS", description: "Market structure shift — the first break of structure against the prior trend, signalling a possible change in direction." },
  { name: "CISD", description: "Change in state of delivery — a shift from one delivery algorithm to another, read from a shift in candle close behaviour." },
  { name: "FVG", description: "Fair value gap — an imbalance left between candles where price moved inefficiently; often revisited before continuation." },
  { name: "Order block", description: "The last opposing candle before a strong, structure-breaking move; treated as a zone of institutional interest." },
  { name: "Breaker", description: "A failed order block that price closes back through, flipping it from support/resistance to the opposite role." },
  { name: "OTE", description: "Optimal trade entry — the 62–79% retracement zone of an impulse leg, used to time entries in the direction of the move." },
  { name: "SMT", description: "Smart money technique/divergence — a correlated pair or index diverges at a high/low, hinting at which one is about to reverse." },
];

/** Inserts the setups above that don't already exist (by slug), kind "setup", active, editable afterwards. Returns how many were added. */
export async function addCommonIctSmcSetups(): Promise<{ added: number; skipped: string[] }> {
  const candidateSlugs = ICT_SMC_SETUPS.map((s) => slugify(s.name));
  const existing = await db()
    .select({ slug: schema.tjStrategies.slug })
    .from(schema.tjStrategies)
    .where(and(eq(schema.tjStrategies.kind, "setup"), inArray(schema.tjStrategies.slug, candidateSlugs)));
  const existingSlugs = new Set(existing.map((r) => r.slug));

  const toInsert: (typeof schema.tjStrategies.$inferInsert)[] = [];
  const skipped: string[] = [];
  for (let i = 0; i < ICT_SMC_SETUPS.length; i += 1) {
    const s = ICT_SMC_SETUPS[i];
    const slug = candidateSlugs[i];
    if (existingSlugs.has(slug)) {
      skipped.push(s.name);
      continue;
    }
    toInsert.push({
      kind: "setup",
      name: s.name,
      slug,
      description: s.description,
      assetClasses: ["forex", "crypto"],
      entryRules: "",
      checklist: [],
      timeframe: "",
      session: "",
      referenceMedia: [],
      notes: "",
      active: true,
    });
  }
  if (toInsert.length) await db().insert(schema.tjStrategies).values(toInsert);
  return { added: toInsert.length, skipped };
}
