import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { storage } from "@/lib/storage";
import type { AssetClass } from "../constants";

/**
 * Export data layer: raw rows (not the statistics-shaped trade facts) so a
 * CSV/JSON export is a complete record, including fields that never appear
 * in an aggregate. Route handlers under app/(app)/export/ check the owner
 * session themselves (requireOwner), then call these and format the response.
 * The full backup is restorable with lib/journal/server/restore.ts.
 */

export type ExportFilter = { assetClass?: AssetClass; accountId?: string; from?: string; to?: string };

export async function exportTrades(filter: ExportFilter = {}): Promise<Record<string, unknown>[]> {
  const t = schema.tjTrades;
  // Trades in Recently deleted are never exported.
  const where: SQL[] = [isNull(t.deletedAt)];
  if (filter.assetClass) where.push(eq(t.assetClass, filter.assetClass));
  if (filter.accountId) where.push(eq(t.accountId, filter.accountId));
  if (filter.from) where.push(gte(t.tradeDate, filter.from));
  if (filter.to) where.push(lte(t.tradeDate, filter.to));

  const rows = await db()
    .select({
      id: t.id,
      slug: t.slug,
      assetClass: t.assetClass,
      accountNickname: schema.tjAccounts.nickname,
      instrumentSymbol: schema.tjInstruments.symbol,
      direction: t.direction,
      status: t.status,
      tradeDate: t.tradeDate,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      quantity: t.quantity,
      currency: t.currency,
      grossPnl: t.grossPnl,
      commission: t.commission,
      financing: t.financing,
      otherCosts: t.otherCosts,
      netPnl: t.netPnl,
      pnlSource: t.pnlSource,
      initialRisk: t.initialRisk,
      riskPct: t.riskPct,
      plannedRr: t.plannedRr,
      realizedR: t.realizedR,
      pips: schema.tjForexDetails.pips,
      pipValue: schema.tjForexDetails.pipValue,
      leverage: schema.tjCryptoDetails.leverage,
      marginUsed: schema.tjCryptoDetails.marginUsed,
      session: t.session,
      timeframe: t.timeframe,
      marketBias: t.marketBias,
      entryModel: t.entryModel,
      entryModels: t.entryModels,
      analysisTimeframes: t.analysisTimeframes,
      confluences: t.confluences,
      sizeInput: t.sizeInput,
      planFollowed: t.planFollowed,
      followedRules: t.followedRules,
      emotionBefore: t.emotionBefore,
      emotionDuring: t.emotionDuring,
      emotionAfter: t.emotionAfter,
      executionRating: t.executionRating,
      disciplineRating: t.disciplineRating,
      mae: t.mae,
      mfe: t.mfe,
      thesis: t.thesis,
      entryReason: t.entryReason,
      exitReason: t.exitReason,
      notes: t.notes,
      lesson: t.lesson,
      privateNotes: t.privateNotes,
      externalId: t.externalId,
      createdAt: t.createdAt,
    })
    .from(t)
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, t.accountId))
    .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, t.instrumentId))
    .leftJoin(schema.tjForexDetails, eq(schema.tjForexDetails.tradeId, t.id))
    .leftJoin(schema.tjCryptoDetails, eq(schema.tjCryptoDetails.tradeId, t.id))
    .where(and(...where))
    .orderBy(asc(t.tradeDate), asc(t.openedAt));

  // Strategy and mistake names, joined per trade ("; "-separated).
  const ids = rows.map((r) => r.id);
  const strategies = new Map<string, string[]>();
  const mistakes = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const [s, m] = await Promise.all([
      db()
        .select({ tradeId: schema.tjTradeStrategies.tradeId, name: schema.tjStrategies.name })
        .from(schema.tjTradeStrategies)
        .innerJoin(schema.tjStrategies, eq(schema.tjStrategies.id, schema.tjTradeStrategies.strategyId))
        .where(inArray(schema.tjTradeStrategies.tradeId, chunk)),
      db()
        .select({ tradeId: schema.tjTradeTags.tradeId, name: schema.tjTags.name })
        .from(schema.tjTradeTags)
        .innerJoin(schema.tjTags, eq(schema.tjTags.id, schema.tjTradeTags.tagId))
        .where(inArray(schema.tjTradeTags.tradeId, chunk)),
    ]);
    for (const r of s) strategies.set(r.tradeId, [...(strategies.get(r.tradeId) ?? []), r.name]);
    for (const r of m) mistakes.set(r.tradeId, [...(mistakes.get(r.tradeId) ?? []), r.name]);
  }

  return rows.map(({ entryModels, analysisTimeframes, confluences, sizeInput, ...r }) =>
    serializeDates({
      ...r,
      // Lists as "; "-separated text, in the order entered; the size as typed in its own columns (quantity stays the real size).
      entryModels: (entryModels ?? []).join("; "),
      analysisTimeframes: (analysisTimeframes ?? []).join("; "),
      confluences: (confluences ?? []).join("; "),
      sizeEnteredAmount: sizeInput?.amount ?? null,
      sizeEnteredCurrency: sizeInput?.currency ?? "",
      sizeEnteredUnit: sizeInput?.unit ?? "",
      sizeEnteredPrice: sizeInput?.price ?? null,
      strategies: (strategies.get(r.id) ?? []).sort().join("; "),
      mistakes: (mistakes.get(r.id) ?? []).sort().join("; "),
    }),
  );
}

export async function exportDailyJournals(assetClass?: AssetClass): Promise<Record<string, unknown>[]> {
  const rows = await db()
    .select()
    .from(schema.tjDailyJournals)
    .where(assetClass ? eq(schema.tjDailyJournals.assetClass, assetClass) : undefined)
    .orderBy(schema.tjDailyJournals.journalDate);
  return rows.map(serializeDates);
}

/** One row per account (with its firm and current phase), for a spreadsheet overview. */
export async function exportAccounts(): Promise<Record<string, unknown>[]> {
  const a = schema.tjAccounts;
  const rows = await db()
    .select({
      id: a.id,
      nickname: a.nickname,
      assetClass: a.assetClass,
      firm: schema.tjPropFirms.name,
      accountKind: a.accountKind,
      challengeType: a.challengeType,
      platform: a.platform,
      status: a.status,
      currency: a.currency,
      accountSize: a.accountSize,
      startingBalance: a.startingBalance,
      recordedBalance: a.recordedBalance,
      recordedEquity: a.recordedEquity,
      recordedAt: a.recordedAt,
      purchaseDate: a.purchaseDate,
      purchaseFee: a.purchaseFee,
      purchaseCurrency: a.purchaseCurrency,
      timezone: a.timezone,
      dailyResetTime: a.dailyResetTime,
      notes: a.notes,
      createdAt: a.createdAt,
    })
    .from(a)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, a.firmId))
    .orderBy(asc(a.nickname));
  const phases = await db()
    .select({ accountId: schema.tjAccountPhases.accountId, name: schema.tjAccountPhases.name, status: schema.tjAccountPhases.status, position: schema.tjAccountPhases.position })
    .from(schema.tjAccountPhases)
    .orderBy(asc(schema.tjAccountPhases.position));
  return rows.map((r) => {
    const own = phases.filter((p) => p.accountId === r.id);
    const current = own.find((p) => p.status === "active") ?? own.at(-1);
    return serializeDates({ ...r, phases: own.map((p) => `${p.name} (${p.status})`).join("; "), currentPhase: current?.name ?? "" });
  });
}

export async function exportTransactions(): Promise<Record<string, unknown>[]> {
  const rows = await db().select().from(schema.tjTransactions).orderBy(schema.tjTransactions.occurredOn);
  return rows.map(serializeDates);
}

/** Identifies a Journal backup file; bump the version whenever its shape changes. */
export const BACKUP_FORMAT = "journal-backup";
/**
 * 4: adds the media manifest (id, storage key, mime, size, sha256 of the stored bytes) and trades' deletedAt.
 * 3: trades carry entryModels, analysisTimeframes, confluences and sizeInput (older backups restore without them).
 * 1–2: older shapes, still restored (see restore.ts).
 */
export const BACKUP_VERSION = 4;

/**
 * Every table a backup carries, in an order where each table comes after the
 * tables it references (the order restore inserts them in). Owner secrets,
 * sessions, trusted devices, access attempts, shares and the activity log are
 * never included. `media` holds image metadata; the bytes are in the separate
 * media archive (buildMediaArchiveStream).
 */
export const BACKUP_TABLES = {
  media: schema.media,
  tjPropFirms: schema.tjPropFirms,
  tjInstruments: schema.tjInstruments,
  tjRuleTemplates: schema.tjRuleTemplates,
  tjAccounts: schema.tjAccounts,
  tjAccountPhases: schema.tjAccountPhases,
  tjAccountSnapshots: schema.tjAccountSnapshots,
  tjTransactions: schema.tjTransactions,
  tjStrategies: schema.tjStrategies,
  tjTags: schema.tjTags,
  tjImportBatches: schema.tjImportBatches,
  tjTrades: schema.tjTrades,
  tjForexDetails: schema.tjForexDetails,
  tjCryptoDetails: schema.tjCryptoDetails,
  tjTradeExecutions: schema.tjTradeExecutions,
  tjTradeMedia: schema.tjTradeMedia,
  tjTradeStrategies: schema.tjTradeStrategies,
  tjTradeTags: schema.tjTradeTags,
  tjDailyJournals: schema.tjDailyJournals,
  tjReviews: schema.tjReviews,
  tjFxRates: schema.tjFxRates,
  tjSettings: schema.tjSettings,
} as const;

export type BackupTableName = keyof typeof BACKUP_TABLES;

/** Tables whose rows belong to one trade (they follow the trade in exports and restores). */
export const TRADE_CHILD_TABLES = ["tjForexDetails", "tjCryptoDetails", "tjTradeExecutions", "tjTradeMedia", "tjTradeStrategies", "tjTradeTags"] as const satisfies readonly BackupTableName[];
export type TradeChildTable = (typeof TRADE_CHILD_TABLES)[number];

export const BACKUP_TABLE_LABELS: Record<BackupTableName, string> = {
  media: "Image records",
  tjPropFirms: "Prop firms",
  tjInstruments: "Instruments",
  tjRuleTemplates: "Rule templates",
  tjAccounts: "Accounts",
  tjAccountPhases: "Account phases",
  tjAccountSnapshots: "Balance snapshots",
  tjTransactions: "Transactions",
  tjStrategies: "Strategies & setups",
  tjTags: "Tags",
  tjImportBatches: "Import batches",
  tjTrades: "Trades",
  tjForexDetails: "Forex trade details",
  tjCryptoDetails: "Crypto trade details",
  tjTradeExecutions: "Partial fills",
  tjTradeMedia: "Trade screenshots",
  tjTradeStrategies: "Trade strategy links",
  tjTradeTags: "Trade tag links",
  tjDailyJournals: "Daily journals",
  tjReviews: "Reviews",
  tjFxRates: "FX rates",
  tjSettings: "Settings",
};

export type BackupOptions = {
  /** Include trades in Recently deleted (with their deletedAt). Off by default. */
  includeDeleted?: boolean;
};

export async function exportFullBackup(options: BackupOptions = {}): Promise<Record<string, unknown[]>> {
  const deleted = options.includeDeleted
    ? []
    : (await db().select({ id: schema.tjTrades.id }).from(schema.tjTrades).where(isNotNull(schema.tjTrades.deletedAt))).map((r) => r.id);
  const out: Record<string, unknown[]> = {};
  for (const [name, table] of Object.entries(BACKUP_TABLES) as [BackupTableName, PgTable][]) {
    let where: SQL | undefined;
    if (deleted.length && name === "tjTrades") where = isNull(schema.tjTrades.deletedAt);
    else if (deleted.length && (TRADE_CHILD_TABLES as readonly string[]).includes(name)) {
      where = notInArray((BACKUP_TABLES[name as TradeChildTable] as typeof schema.tjTradeTags).tradeId, deleted);
    }
    const rows = await db().select().from(table).where(where);
    out[name] = rows.map((r: Record<string, unknown>) => serializeDates(r));
  }
  return out;
}

/** One image in the backup's media manifest. */
export type MediaManifestEntry = {
  id: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  /** SHA-256 (hex) of the stored bytes; null when the file couldn't be read when the backup was made. */
  sha256: string | null;
};

export type BackupDocument = {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  /** Whether trades in Recently deleted were included. */
  includesDeleted: boolean;
  tables: Record<string, unknown[]>;
  /** Every image record, with the hash of its stored file (the bytes themselves are in the media archive). */
  mediaManifest: MediaManifestEntry[];
};

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Reads each image from storage (one at a time) to record its hash. */
export async function buildMediaManifest(rows: { id: string; storageKey: string; mimeType: string; sizeBytes: number }[]): Promise<MediaManifestEntry[]> {
  const out: MediaManifestEntry[] = [];
  const store = storage();
  for (const m of rows) {
    const bytes = await store.get(m.storageKey).catch(() => null);
    out.push({ id: m.id, storageKey: m.storageKey, mimeType: m.mimeType, sizeBytes: m.sizeBytes, sha256: bytes ? sha256Hex(bytes) : null });
  }
  return out;
}

/** The complete, restorable backup document. */
export async function buildBackup(options: BackupOptions = {}): Promise<BackupDocument> {
  const tables = await exportFullBackup(options);
  const mediaRows = (tables.media ?? []) as { id: string; storageKey: string; mimeType: string; sizeBytes: number }[];
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    includesDeleted: !!options.includeDeleted,
    tables,
    mediaManifest: await buildMediaManifest(mediaRows),
  };
}

/* ------------------------------ Media archive ----------------------------- */

export const MEDIA_ARCHIVE_FORMAT = "journal-media-archive";
export const MEDIA_ARCHIVE_VERSION = 1;

export type MediaArchiveItem = { id: string; mime: string; sha256: string; base64: string };

/**
 * The image files themselves, as one JSON document streamed item by item
 * (never the whole archive in memory):
 *
 *   {"format":"journal-media-archive","version":1,"exportedAt":"…","items":[
 *   {"id":"…","mime":"image/webp","sha256":"…","base64":"…"},
 *   …
 *   ],"missing":["<id of a record whose file couldn't be read>"]}
 *
 * Each item sits on its own line, so restoring can read it line by line too.
 */
export function buildMediaArchiveStream(): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let rows: { id: string; storageKey: string; mimeType: string }[] | null = null;
  let index = 0;
  let wrote = 0;
  const missing: string[] = [];
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (rows === null) {
          rows = await db().select({ id: schema.media.id, storageKey: schema.media.storageKey, mimeType: schema.media.mimeType }).from(schema.media).orderBy(asc(schema.media.createdAt), asc(schema.media.id));
          const header = JSON.stringify({ format: MEDIA_ARCHIVE_FORMAT, version: MEDIA_ARCHIVE_VERSION, exportedAt: new Date().toISOString() });
          controller.enqueue(enc.encode(`${header.slice(0, -1)},"items":[\n`));
          return;
        }
        while (index < rows.length) {
          const m = rows[index++];
          const bytes = await storage()
            .get(m.storageKey)
            .catch(() => null);
          if (!bytes) {
            missing.push(m.id);
            continue;
          }
          const item: MediaArchiveItem = { id: m.id, mime: m.mimeType, sha256: sha256Hex(bytes), base64: Buffer.from(bytes).toString("base64") };
          controller.enqueue(enc.encode(`${wrote++ ? ",\n" : ""}${JSON.stringify(item)}`));
          return;
        }
        controller.enqueue(enc.encode(`${wrote ? "\n" : ""}],"missing":${JSON.stringify(missing)}}\n`));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

function serializeDates(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

/** Simple, RFC4180-safe CSV serialization of a flat row shape. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))];
  return lines.join("\r\n");
}
