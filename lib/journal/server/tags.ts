import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { round } from "../calc/common";
import { JournalError, uniqueSlug } from "./common";

/** Mistake tags (tj_tags, kind "mistake"): CRUD plus trade count and R/net impact. */

export type MistakeTagInput = { name: string; description: string; active: boolean };

export async function listMistakeTags() {
  return db().select().from(schema.tjTags).where(eq(schema.tjTags.kind, "mistake")).orderBy(asc(schema.tjTags.name));
}

export type MistakeTagStats = { trades: number; totalR: number | null; netByCurrency: Record<string, number> };

export async function mistakeTagStats(tagId: string): Promise<MistakeTagStats> {
  const t = schema.tjTrades;
  const rows = await db()
    .select({ currency: t.currency, net: t.netPnl, r: t.realizedR })
    .from(schema.tjTradeTags)
    .innerJoin(t, eq(t.id, schema.tjTradeTags.tradeId))
    .where(and(eq(schema.tjTradeTags.tagId, tagId), eq(t.status, "closed")));
  const netByCurrency: Record<string, number> = {};
  let totalR = 0;
  let rCount = 0;
  for (const row of rows) {
    if (typeof row.net === "number") netByCurrency[row.currency] = round((netByCurrency[row.currency] ?? 0) + row.net, 2);
    if (typeof row.r === "number") {
      totalR = round(totalR + row.r, 2);
      rCount += 1;
    }
  }
  return { trades: rows.length, totalR: rCount ? totalR : null, netByCurrency };
}

export async function createMistakeTag(input: MistakeTagInput) {
  const slug = await uniqueSlug(
    input.name,
    async (candidate) => !!(await db().select({ id: schema.tjTags.id }).from(schema.tjTags).where(eq(schema.tjTags.slug, candidate)).limit(1)).length,
    "mistake",
  );
  const [row] = await db()
    .insert(schema.tjTags)
    .values({ kind: "mistake", name: input.name, description: input.description, active: input.active, slug })
    .returning();
  return row;
}

export async function updateMistakeTag(id: string, input: MistakeTagInput) {
  const [row] = await db()
    .update(schema.tjTags)
    .set({ name: input.name, description: input.description, active: input.active })
    .where(and(eq(schema.tjTags.id, id), eq(schema.tjTags.kind, "mistake")))
    .returning();
  if (!row) throw new JournalError("That mistake tag no longer exists.");
  return row;
}

export async function deleteMistakeTag(id: string) {
  const [used] = await db().select({ tradeId: schema.tjTradeTags.tradeId }).from(schema.tjTradeTags).where(eq(schema.tjTradeTags.tagId, id)).limit(1);
  if (used) throw new JournalError("This mistake tag is used by at least one trade. Deactivate it instead.");
  await db().delete(schema.tjTags).where(and(eq(schema.tjTags.id, id), eq(schema.tjTags.kind, "mistake")));
}
