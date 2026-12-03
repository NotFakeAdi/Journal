import "server-only";
import { and, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Owner-only search across the journal: trades, strategies & setups, daily
 * journals and reviews. Plain ILIKE against text columns — no AI, no
 * external calls. `%`/`_` in the query are escaped so they are matched
 * literally rather than as SQL wildcards, and everything is parameterised
 * (never string-concatenated into the query).
 */

export type SearchResultType = "trade" | "strategy" | "daily" | "review";

export type SearchResult = {
  type: SearchResultType;
  id: string;
  title: string;
  snippet: string;
  href: string;
  /** ISO date (YYYY-MM-DD) the result is ordered by. */
  date: string;
};

const DEFAULT_LIMIT = 8;

/** Escapes `%`, `_` and `\` so an ILIKE pattern matches them literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function likePattern(query: string): string {
  return `%${escapeLike(query)}%`;
}

/** A short excerpt around the first field that contains the query (case-insensitive); falls back to the first non-empty field. */
function snippetFrom(fields: (string | null | undefined)[], query: string): string {
  const q = query.toLowerCase();
  for (const field of fields) {
    if (!field) continue;
    const idx = field.toLowerCase().indexOf(q);
    if (idx === -1) continue;
    const start = Math.max(0, idx - 50);
    const end = Math.min(field.length, idx + q.length + 90);
    const excerpt = field.slice(start, end).trim();
    return `${start > 0 ? "…" : ""}${excerpt}${end < field.length ? "…" : ""}`;
  }
  const first = fields.find((f) => f && f.trim());
  if (!first) return "";
  return first.length > 140 ? `${first.slice(0, 140)}…` : first;
}

async function searchTrades(query: string, limit: number): Promise<SearchResult[]> {
  const pattern = likePattern(query);
  const rows = await db()
    .select({
      id: schema.tjTrades.id,
      slug: schema.tjTrades.slug,
      assetClass: schema.tjTrades.assetClass,
      direction: schema.tjTrades.direction,
      tradeDate: schema.tjTrades.tradeDate,
      notes: schema.tjTrades.notes,
      lesson: schema.tjTrades.lesson,
      entryReason: schema.tjTrades.entryReason,
      exitReason: schema.tjTrades.exitReason,
      thesis: schema.tjTrades.thesis,
      privateNotes: schema.tjTrades.privateNotes,
      entryModels: schema.tjTrades.entryModels,
      confluences: schema.tjTrades.confluences,
      symbol: schema.tjInstruments.symbol,
      displayName: schema.tjInstruments.displayName,
    })
    .from(schema.tjTrades)
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, schema.tjTrades.instrumentId))
    .where(
      and(
        isNull(schema.tjTrades.deletedAt),
        or(
          sql`${schema.tjTrades.slug} ilike ${pattern}`,
          sql`${schema.tjInstruments.symbol} ilike ${pattern}`,
          sql`${schema.tjTrades.notes} ilike ${pattern}`,
          sql`${schema.tjTrades.lesson} ilike ${pattern}`,
          sql`${schema.tjTrades.entryReason} ilike ${pattern}`,
          sql`${schema.tjTrades.exitReason} ilike ${pattern}`,
          sql`${schema.tjTrades.thesis} ilike ${pattern}`,
          sql`${schema.tjTrades.privateNotes} ilike ${pattern}`,
          // Entry models and confluences: any list element matches (element by element, never the JSON text).
          sql`exists (select 1 from jsonb_array_elements_text(${schema.tjTrades.entryModels}) as em(v) where em.v ilike ${pattern})`,
          sql`exists (select 1 from jsonb_array_elements_text(${schema.tjTrades.confluences}) as cf(v) where cf.v ilike ${pattern})`,
        ),
      ),
    )
    .orderBy(desc(schema.tjTrades.tradeDate), desc(schema.tjTrades.createdAt))
    .limit(limit);

  return rows.map((t) => ({
    type: "trade" as const,
    id: t.id,
    title: `${t.displayName || t.symbol} · ${t.direction === "long" ? "Long" : "Short"}`,
    snippet: snippetFrom(
      [
        t.notes,
        t.lesson,
        t.thesis,
        t.entryReason,
        t.exitReason,
        t.privateNotes,
        t.entryModels?.length ? `Entry models: ${t.entryModels.join(", ")}` : "",
        t.confluences?.length ? `Confluences: ${t.confluences.join(", ")}` : "",
      ],
      query,
    ),
    href: `/${t.assetClass}/trades/${t.id}`,
    date: t.tradeDate,
  }));
}

async function searchStrategies(query: string, limit: number): Promise<SearchResult[]> {
  const pattern = likePattern(query);
  const rows = await db()
    .select({
      id: schema.tjStrategies.id,
      kind: schema.tjStrategies.kind,
      name: schema.tjStrategies.name,
      description: schema.tjStrategies.description,
      updatedAt: schema.tjStrategies.updatedAt,
    })
    .from(schema.tjStrategies)
    .where(or(sql`${schema.tjStrategies.name} ilike ${pattern}`, sql`${schema.tjStrategies.description} ilike ${pattern}`))
    .orderBy(desc(schema.tjStrategies.updatedAt))
    .limit(limit);

  return rows.map((s) => ({
    type: "strategy" as const,
    id: s.id,
    title: s.name,
    snippet: snippetFrom([s.description], query),
    href: "/strategies",
    date: s.updatedAt.toISOString().slice(0, 10),
  }));
}

async function searchDaily(query: string, limit: number): Promise<SearchResult[]> {
  const pattern = likePattern(query);
  const textCols = [
    schema.tjDailyJournals.marketOutlook,
    schema.tjDailyJournals.preMarketPlan,
    schema.tjDailyJournals.htfBias,
    schema.tjDailyJournals.keyLevels,
    schema.tjDailyJournals.liquidityObjectives,
    schema.tjDailyJournals.expectedSetups,
    schema.tjDailyJournals.psychology,
    schema.tjDailyJournals.mistakes,
    schema.tjDailyJournals.lessons,
    schema.tjDailyJournals.reflection,
  ];
  const rows = await db()
    .select({
      id: schema.tjDailyJournals.id,
      assetClass: schema.tjDailyJournals.assetClass,
      journalDate: schema.tjDailyJournals.journalDate,
      marketOutlook: schema.tjDailyJournals.marketOutlook,
      preMarketPlan: schema.tjDailyJournals.preMarketPlan,
      htfBias: schema.tjDailyJournals.htfBias,
      keyLevels: schema.tjDailyJournals.keyLevels,
      liquidityObjectives: schema.tjDailyJournals.liquidityObjectives,
      expectedSetups: schema.tjDailyJournals.expectedSetups,
      psychology: schema.tjDailyJournals.psychology,
      mistakes: schema.tjDailyJournals.mistakes,
      lessons: schema.tjDailyJournals.lessons,
      reflection: schema.tjDailyJournals.reflection,
    })
    .from(schema.tjDailyJournals)
    .where(or(...textCols.map((col) => sql`${col} ilike ${pattern}` as SQL)))
    .orderBy(desc(schema.tjDailyJournals.journalDate))
    .limit(limit);

  return rows.map((d) => ({
    type: "daily" as const,
    id: d.id,
    title: `${d.assetClass === "forex" ? "Forex" : "Crypto"} journal · ${d.journalDate}`,
    snippet: snippetFrom(
      [d.marketOutlook, d.preMarketPlan, d.htfBias, d.keyLevels, d.liquidityObjectives, d.expectedSetups, d.psychology, d.mistakes, d.lessons, d.reflection],
      query,
    ),
    href: `/daily/${d.assetClass}/${d.journalDate}`,
    date: d.journalDate,
  }));
}

async function searchReviews(query: string, limit: number): Promise<SearchResult[]> {
  const pattern = likePattern(query);
  const rows = await db()
    .select({
      id: schema.tjReviews.id,
      title: schema.tjReviews.title,
      kind: schema.tjReviews.kind,
      periodStart: schema.tjReviews.periodStart,
      reflectionText: sql<string>`${schema.tjReviews.reflection}::text`,
    })
    .from(schema.tjReviews)
    .where(or(sql`${schema.tjReviews.title} ilike ${pattern}`, sql`${schema.tjReviews.reflection}::text ilike ${pattern}`))
    .orderBy(desc(schema.tjReviews.periodStart))
    .limit(limit);

  return rows.map((r) => ({
    type: "review" as const,
    id: r.id,
    title: r.title || `${r.kind === "weekly" ? "Weekly" : "Monthly"} review · ${r.periodStart}`,
    snippet: snippetFrom([r.reflectionText], query),
    href: `/reviews/${r.id}`,
    date: r.periodStart,
  }));
}

export type JournalSearchOptions = {
  /** Restrict to one result type; omit to search everything. */
  type?: SearchResultType;
  /** Max results per type (not a total cap). Default 8. */
  limit?: number;
};

/** Runs the owner-only search. The caller must have already checked `requireOwner()`/`requireOwnerPage()`. */
export async function searchJournal(rawQuery: string, options: JournalSearchOptions = {}): Promise<SearchResult[]> {
  const query = rawQuery.trim();
  if (!query) return [];
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), 50);

  const jobs: Promise<SearchResult[]>[] = [];
  if (!options.type || options.type === "trade") jobs.push(searchTrades(query, limit));
  if (!options.type || options.type === "strategy") jobs.push(searchStrategies(query, limit));
  if (!options.type || options.type === "daily") jobs.push(searchDaily(query, limit));
  if (!options.type || options.type === "review") jobs.push(searchReviews(query, limit));

  const results = await Promise.all(jobs);
  return results.flat().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
