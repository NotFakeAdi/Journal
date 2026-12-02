import "server-only";
import { count, getTableColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, schema } from "@/db";
import { totalsByKey } from "../calc/common";
import { JournalError, type Tx } from "./common";
import { BACKUP_FORMAT, BACKUP_TABLE_LABELS, BACKUP_TABLES, BACKUP_VERSION, type BackupTableName } from "./export";

/**
 * Restore a complete Journal backup (lib/journal/server/export.ts buildBackup)
 * into an EMPTY journal. Nothing is ever overwritten or deleted:
 *  - restore is refused while any account, trade, transaction, daily journal
 *    or review exists (with the counts, so the reason is clear);
 *  - everything is inserted in one transaction, so a restore either lands
 *    completely or not at all;
 *  - ids and relations are preserved. The only exceptions are configuration
 *    rows a fresh journal may already hold (the seeded EURUSD pair, a
 *    strategy/tag/firm with the same name, an image record for the same file):
 *    the existing row is kept as is and the restored records point to it.
 *    Settings and FX rates already present are kept, not replaced.
 * Every restored trade keeps its stored figures (P&L, R, risk, pips) exactly.
 */

const MAX_PROBLEMS = 20;

const envelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT).optional(),
  version: z.number().int().min(1).optional(),
  exportedAt: z.string().optional(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()), "Each table in a backup is a list of rows.")),
});

type Row = Record<string, unknown>;
type Tables = Record<BackupTableName, Row[]>;

export type ParsedBackup = {
  version: number;
  exportedAt: string | null;
  tables: Tables;
  /** Tables or columns in the file this version does not know (ignored). */
  ignored: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a backup's envelope with zod, then every row against the table's own column definitions. */
export function parseBackup(input: unknown): ParsedBackup {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success) {
    throw new JournalError("This file isn't a Journal backup: it needs a “tables” object with a list of rows per table.");
  }
  const doc = envelope.data;
  const version = doc.version ?? 1;
  if (version > BACKUP_VERSION) {
    throw new JournalError(`This backup was made by a newer version of the journal (format ${version}); this one reads up to ${BACKUP_VERSION}.`);
  }
  if (!doc.tables.tjTrades && !doc.tables.tjAccounts) {
    throw new JournalError("This file has no accounts or trades table, so it isn't a Journal backup.");
  }

  const problems: string[] = [];
  const ignored = new Set<string>();
  const tables = {} as Tables;
  for (const name of Object.keys(doc.tables)) if (!(name in BACKUP_TABLES)) ignored.add(name);

  for (const [name, table] of Object.entries(BACKUP_TABLES) as [BackupTableName, PgTable][]) {
    const columns = getTableColumns(table);
    const rows = doc.tables[name] ?? [];
    const out: Row[] = [];
    rows.forEach((raw, index) => {
      const row: Row = {};
      for (const key of Object.keys(raw)) if (!(key in columns)) ignored.add(`${name}.${key}`);
      for (const [key, col] of Object.entries(columns)) {
        const where = `${BACKUP_TABLE_LABELS[name]} row ${index + 1}, ${key}`;
        const value = raw[key];
        if (value === undefined) {
          if (col.notNull && !col.hasDefault) problems.push(`${where}: missing.`);
          continue;
        }
        if (value === null) {
          if (col.notNull) problems.push(`${where}: can't be empty.`);
          else row[key] = null;
          continue;
        }
        switch (col.dataType) {
          case "date": {
            const d = typeof value === "string" ? new Date(value) : null;
            if (!d || Number.isNaN(d.getTime())) problems.push(`${where}: not a date and time.`);
            else row[key] = d;
            break;
          }
          case "number":
            if (typeof value !== "number" || !Number.isFinite(value) || (col.columnType === "PgInteger" && !Number.isInteger(value))) {
              problems.push(`${where}: not a valid number.`);
            } else row[key] = value;
            break;
          case "boolean":
            if (typeof value !== "boolean") problems.push(`${where}: not true/false.`);
            else row[key] = value;
            break;
          case "string":
            if (typeof value !== "string") problems.push(`${where}: not text.`);
            else if (col.columnType === "PgUUID" && !UUID.test(value)) problems.push(`${where}: not a valid id.`);
            else if (col.columnType === "PgDateString" && !DATE_KEY.test(value)) problems.push(`${where}: not a YYYY-MM-DD date.`);
            else row[key] = value;
            break;
          default:
            row[key] = value; // json
        }
        if (problems.length >= MAX_PROBLEMS) break;
      }
      out.push(row);
    });
    tables[name] = out;
    if (problems.length >= MAX_PROBLEMS) break;
  }
  checkTradeContext(tables.tjTrades ?? [], problems);
  if (problems.length) {
    throw new JournalError(`The backup didn't pass validation, so nothing was restored. ${problems.slice(0, 5).join(" ")}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ""}`);
  }

  // Ids must be unique inside the file.
  for (const name of Object.keys(tables) as BackupTableName[]) {
    const seen = new Set<string>();
    for (const row of tables[name]) {
      const key = typeof row.id === "string" ? row.id : null;
      if (!key) continue;
      if (seen.has(key)) throw new JournalError(`The backup lists the same ${BACKUP_TABLE_LABELS[name].toLowerCase()} id twice (${key}); it may be damaged.`);
      seen.add(key);
    }
  }

  return { version, exportedAt: doc.exportedAt ?? null, tables, ignored: [...ignored].sort() };
}

/**
 * Trade context lists (backup format 3+): each must be a list of text, and the
 * size as typed an object with a unit, amount, currency and price (or empty).
 * Older backups have none of these: the lists start empty and a saved single
 * entry model becomes a one-item list (see restoreBackup).
 */
function checkTradeContext(rows: Row[], problems: string[]) {
  const label = BACKUP_TABLE_LABELS.tjTrades;
  rows.forEach((row, index) => {
    for (const key of ["entryModels", "analysisTimeframes", "confluences"] as const) {
      const v = row[key];
      if (v === undefined) continue;
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) problems.push(`${label} row ${index + 1}, ${key}: must be a list of text.`);
    }
    const size = row.sizeInput;
    if (size !== undefined && size !== null) {
      const s = size as Record<string, unknown>;
      const ok =
        typeof size === "object" &&
        (s.unit === "quote" || s.unit === "base" || s.unit === "risk") &&
        typeof s.amount === "number" &&
        Number.isFinite(s.amount) &&
        typeof s.currency === "string" &&
        typeof s.price === "number" &&
        Number.isFinite(s.price);
      if (!ok) problems.push(`${label} row ${index + 1}, sizeInput: must be empty or { unit: "quote" | "base" | "risk", amount, currency, price }.`);
    }
  });
}

/** An older backup's trade (no entry-model list): its single entry model becomes a one-item list. */
function withEntryModelList(r: Row): Row {
  if (r.entryModels !== undefined) return r;
  const single = typeof r.entryModel === "string" ? r.entryModel.trim() : "";
  return { ...r, entryModels: single ? [single] : [] };
}

/* ------------------------------ Empty check ------------------------------ */

const BLOCKING: BackupTableName[] = ["tjAccounts", "tjTrades", "tjTransactions", "tjDailyJournals", "tjReviews"];

async function blockers(tx: Tx | ReturnType<typeof db>): Promise<string[]> {
  const out: string[] = [];
  for (const name of BLOCKING) {
    const [row] = await tx.select({ n: count() }).from(BACKUP_TABLES[name] as PgTable);
    const n = Number(row?.n ?? 0);
    if (n > 0) out.push(`${n} ${BACKUP_TABLE_LABELS[name].toLowerCase()}`);
  }
  return out;
}

/* --------------------------------- Plan ---------------------------------- */

type RemapTable = "media" | "tjPropFirms" | "tjInstruments" | "tjStrategies" | "tjTags";

type Plan = {
  /** backup id → id in this journal (the same id unless an existing row is reused). */
  ids: Record<RemapTable, Map<string, string>>;
  /** Rows not inserted because the journal already holds them (by index). */
  skip: Partial<Record<BackupTableName, Set<number>>>;
  notes: string[];
};

async function planRestore(tx: Tx | ReturnType<typeof db>, parsed: ParsedBackup): Promise<Plan> {
  const t = parsed.tables;
  const plan: Plan = {
    ids: { media: new Map(), tjPropFirms: new Map(), tjInstruments: new Map(), tjStrategies: new Map(), tjTags: new Map() },
    skip: {},
    notes: [],
  };
  const skip = (name: BackupTableName, index: number) => (plan.skip[name] ??= new Set()).add(index);

  /** Reuse an existing row with the same id or natural key; otherwise keep the backup's id. */
  async function reuse(name: RemapTable, naturalKey: (r: Row) => string, describe: (r: Row) => string) {
    const existing = (await tx.select().from(BACKUP_TABLES[name] as PgTable)) as Row[];
    const byId = new Set(existing.map((r) => String(r.id)));
    const byKey = new Map(existing.map((r) => [naturalKey(r), String(r.id)]));
    const reused: string[] = [];
    t[name].forEach((row, index) => {
      const id = String(row.id);
      if (byId.has(id)) {
        plan.ids[name].set(id, id);
        skip(name, index);
      } else if (byKey.has(naturalKey(row))) {
        plan.ids[name].set(id, byKey.get(naturalKey(row))!);
        skip(name, index);
        reused.push(describe(row));
      } else {
        plan.ids[name].set(id, id);
      }
    });
    return reused;
  }

  const media = await reuse("media", (r) => String(r.storageKey), (r) => String(r.filename));
  if (media.length) plan.notes.push(`${media.length} image record(s) already exist here and are reused.`);
  const firms = await reuse("tjPropFirms", (r) => String(r.slug), (r) => String(r.name));
  if (firms.length) plan.notes.push(`Prop firm(s) already here, kept as they are: ${firms.join(", ")}.`);
  const instruments = await reuse("tjInstruments", (r) => `${r.assetClass}|${r.symbol}|${r.marketType}`, (r) => String(r.symbol));
  if (instruments.length) {
    plan.notes.push(`Instrument(s) already here, kept with their current spec (restored trades keep their saved figures): ${instruments.join(", ")}.`);
  }
  const strategies = await reuse("tjStrategies", (r) => `${r.kind}|${r.slug}`, (r) => String(r.name));
  if (strategies.length) plan.notes.push(`Strategies/setups already here, kept as they are: ${strategies.join(", ")}.`);
  const tags = await reuse("tjTags", (r) => `${r.kind}|${r.slug}`, (r) => String(r.name));
  if (tags.length) plan.notes.push(`Tags already here, kept as they are: ${tags.join(", ")}.`);

  // Id-only tables: skip rows already present (same id).
  for (const name of ["tjRuleTemplates", "tjImportBatches"] as const) {
    if (!t[name].length) continue;
    const existing = new Set(((await tx.select().from(BACKUP_TABLES[name] as PgTable)) as Row[]).map((r) => String(r.id)));
    t[name].forEach((row, index) => existing.has(String(row.id)) && skip(name, index));
  }

  // FX rates and settings already present are kept, never replaced.
  if (t.tjFxRates.length) {
    const existing = (await tx.select().from(schema.tjFxRates)) as Row[];
    const keys = new Set(existing.map((r) => `${r.fromCurrency}|${r.toCurrency}|${r.asOf}`));
    const ids = new Set(existing.map((r) => String(r.id)));
    let kept = 0;
    t.tjFxRates.forEach((row, index) => {
      if (ids.has(String(row.id)) || keys.has(`${row.fromCurrency}|${row.toCurrency}|${row.asOf}`)) {
        skip("tjFxRates", index);
        kept += 1;
      }
    });
    if (kept) plan.notes.push(`${kept} FX rate(s) for the same pair and date already exist here and are kept.`);
  }
  if (t.tjSettings.length) {
    const existing = new Set(((await tx.select().from(schema.tjSettings)) as Row[]).map((r) => String(r.key)));
    const kept: string[] = [];
    t.tjSettings.forEach((row, index) => {
      if (existing.has(String(row.key))) {
        skip("tjSettings", index);
        kept.push(String(row.key));
      }
    });
    if (kept.length) plan.notes.push(`Your current settings (${kept.join(", ")}) are kept; the backup's copy is not applied.`);
  }

  // Images the backup refers to but neither holds nor finds here (older backups carried no image records).
  const known = new Set<string>([...plan.ids.media.values()]);
  const existingMedia = (await tx.select({ id: schema.media.id }).from(schema.media)).map((r) => r.id);
  for (const id of existingMedia) known.add(id);
  for (const id of existingMedia) if (!plan.ids.media.has(id)) plan.ids.media.set(id, id);
  const missingScreens = t.tjTradeMedia.filter((r) => !known.has(plan.ids.media.get(String(r.mediaId)) ?? String(r.mediaId))).length;
  if (missingScreens) plan.notes.push(`${missingScreens} screenshot link(s) point to images that aren't in the backup or this journal; they are left out.`);

  return plan;
}

/* ------------------------------- Preview --------------------------------- */

export type RestorePreview = {
  version: number;
  exportedAt: string | null;
  counts: { table: BackupTableName; label: string; rows: number }[];
  trades: { forex: number; crypto: number; netByCurrency: Record<string, number> };
  blockers: string[];
  notes: string[];
  ignored: string[];
  canRestore: boolean;
};

export async function previewRestore(parsed: ParsedBackup): Promise<RestorePreview> {
  const [blocking, plan] = await Promise.all([blockers(db()), planRestore(db(), parsed)]);
  return summarize(parsed, blocking, plan);
}

function summarize(parsed: ParsedBackup, blocking: string[], plan: Plan): RestorePreview {
  let forex = 0;
  let crypto = 0;
  for (const tr of parsed.tables.tjTrades) {
    if (tr.assetClass === "forex") forex += 1;
    else crypto += 1;
  }
  const netByCurrency = totalsByKey(parsed.tables.tjTrades, (tr) => String(tr.currency), (tr) => (typeof tr.netPnl === "number" ? tr.netPnl : null));
  return {
    version: parsed.version,
    exportedAt: parsed.exportedAt,
    counts: (Object.keys(BACKUP_TABLES) as BackupTableName[]).map((table) => ({ table, label: BACKUP_TABLE_LABELS[table], rows: parsed.tables[table].length })),
    trades: { forex, crypto, netByCurrency },
    blockers: blocking.length
      ? [`This journal already holds ${blocking.join(", ")}. A backup is restored only into an empty journal, so nothing is overwritten. Start from a fresh database to restore.`]
      : [],
    notes: plan.notes,
    ignored: parsed.ignored,
    canRestore: blocking.length === 0,
  };
}

/* ------------------------------- Restore --------------------------------- */

export type RestoreResult = { inserted: Partial<Record<BackupTableName, number>>; notes: string[] };

const CHUNK = 200;

export async function restoreBackup(parsed: ParsedBackup): Promise<RestoreResult> {
  try {
    return await db().transaction(async (tx) => {
      const blocking = await blockers(tx);
      if (blocking.length) {
        throw new JournalError(`Nothing was restored: this journal already holds ${blocking.join(", ")}. A backup is restored only into an empty journal.`);
      }
      const plan = await planRestore(tx, parsed);
      const id = (name: RemapTable, value: unknown) => (typeof value === "string" ? (plan.ids[name].get(value) ?? value) : value);
      const knownMedia = new Set(plan.ids.media.values());
      const mediaOrNull = (value: unknown) => {
        const mapped = id("media", value);
        return typeof mapped === "string" && knownMedia.has(mapped) ? mapped : null;
      };
      const mediaList = (value: unknown) => (Array.isArray(value) ? value.map((v) => mediaOrNull(v)).filter((v): v is string => !!v) : value);

      /** Per-table reference rewrites; returning null drops the row. */
      const transform: Partial<Record<BackupTableName, (r: Row) => Row | null>> = {
        tjPropFirms: (r) => ({ ...r, logoId: mediaOrNull(r.logoId) }),
        tjRuleTemplates: (r) => ({ ...r, firmId: id("tjPropFirms", r.firmId) }),
        tjAccounts: (r) => ({ ...r, firmId: id("tjPropFirms", r.firmId) }),
        tjTransactions: (r) => ({ ...r, firmId: id("tjPropFirms", r.firmId), receiptId: mediaOrNull(r.receiptId) }),
        tjStrategies: (r) => ({ ...r, referenceMedia: mediaList(r.referenceMedia) }),
        tjTrades: (r) => ({ ...withEntryModelList(r), instrumentId: id("tjInstruments", r.instrumentId) }),
        tjTradeMedia: (r) => {
          const mediaId = mediaOrNull(r.mediaId);
          return mediaId ? { ...r, mediaId } : null;
        },
        tjTradeStrategies: (r) => ({ ...r, strategyId: id("tjStrategies", r.strategyId) }),
        tjTradeTags: (r) => ({ ...r, tagId: id("tjTags", r.tagId) }),
        tjDailyJournals: (r) => ({ ...r, media: mediaList(r.media) }),
      };

      const inserted: RestoreResult["inserted"] = {};
      for (const [name, table] of Object.entries(BACKUP_TABLES) as [BackupTableName, PgTable][]) {
        const skip = plan.skip[name];
        const rows = parsed.tables[name]
          .map((r, index) => (skip?.has(index) ? null : (transform[name]?.(r) ?? r)))
          .filter((r): r is Row => r !== null);
        for (let i = 0; i < rows.length; i += CHUNK) {
          await tx.insert(table).values(rows.slice(i, i + CHUNK) as never);
        }
        if (rows.length) inserted[name] = rows.length;
      }
      return { inserted, notes: plan.notes };
    });
  } catch (err) {
    // node-postgres errors may arrive wrapped by drizzle (as `cause`).
    const pgErr = typeof err === "object" && err && !("code" in err) && "cause" in err ? (err as { cause: unknown }).cause : err;
    if (typeof pgErr === "object" && pgErr && "code" in pgErr) {
      const e = pgErr as { code?: string; constraint?: string; detail?: string };
      if (e.code === "23503") throw new JournalError(`Nothing was restored: the backup refers to a record it doesn't contain (${e.constraint ?? "a reference"}). It may be incomplete.`);
      if (e.code === "23505") throw new JournalError(`Nothing was restored: a record in the backup clashes with one already here (${e.constraint ?? "a unique value"}).`);
    }
    throw err;
  }
}
