import "server-only";
import { and, desc, eq, gte, getTableColumns, inArray } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, schema } from "@/db";
import { storage } from "@/lib/storage";
import { totalsByKey } from "../calc/common";
import { JournalError, type Tx } from "./common";
import {
  BACKUP_FORMAT,
  BACKUP_TABLE_LABELS,
  BACKUP_TABLES,
  BACKUP_VERSION,
  MEDIA_ARCHIVE_FORMAT,
  sha256Hex,
  TRADE_CHILD_TABLES,
  type BackupTableName,
  type MediaManifestEntry,
  type TradeChildTable,
} from "./export";

/**
 * Restore a Journal backup (lib/journal/server/export.ts buildBackup), into an
 * empty journal or one that already holds data.
 *
 *   upload → parseBackup (zod envelope, every row checked against its table's
 *   columns, the format version detected and older formats migrated) →
 *   previewRestore (per table: new records, exact duplicates, conflicts; the
 *   media manifest checked against storage) → restoreBackup in ONE transaction.
 *
 * Classification of each backup record against this journal:
 *  - new: no record with the same id and no clash on a natural key;
 *  - duplicate: the same id (or the same natural key) with identical content;
 *  - conflict: the same id with different content, or a natural-key clash
 *    (a trade's account + external id or slug, an account/firm/strategy/tag
 *    slug, an instrument's symbol, a daily journal's day, a review's period…).
 * A trade is compared together with everything attached to it (details,
 * fills, screenshot/strategy/tag links), and those rows always follow it.
 *
 * Modes:
 *  - "add" (default): add new records; duplicates are skipped and every
 *    conflict keeps this journal's version. Nothing here changes.
 *  - "resolve": add new records; each conflict keeps "mine" or takes "theirs"
 *    (the backup's), per conflict or with one bulk choice.
 *  - "replace": wipes the journal tables (image records are kept, so no file
 *    is orphaned) and restores the backup. Needs confirm === "REPLACE"; the
 *    route also requires a backup download in the last hour.
 * Nothing is ever overwritten silently: only an explicit "theirs" or
 * "replace" changes an existing record. On any failure the transaction rolls
 * back and the error names the table, row and reason.
 */

const MAX_PROBLEMS = 20;
const CHUNK = 200;

const manifestEntrySchema = z.object({
  id: z.uuid(),
  storageKey: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().min(0),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .nullable(),
});

const envelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT).optional(),
  version: z.number().int().min(1).optional(),
  exportedAt: z.string().optional(),
  includesDeleted: z.boolean().optional(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()), "Each table in a backup is a list of rows.")),
  mediaManifest: z.array(manifestEntrySchema, "The media manifest must be a list of { id, storageKey, mimeType, sizeBytes, sha256 }.").optional(),
});

type Row = Record<string, unknown>;
type Tables = Record<BackupTableName, Row[]>;

export type ParsedBackup = {
  version: number;
  exportedAt: string | null;
  tables: Tables;
  /** null for backups older than format 4 (no manifest). */
  mediaManifest: MediaManifestEntry[] | null;
  /** Tables or columns in the file this version does not know (ignored). */
  ignored: string[];
  /** What was migrated from an older format, in plain words. */
  migrations: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a backup's envelope with zod, then every row against the table's own column definitions. */
export function parseBackup(input: unknown): ParsedBackup {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success) {
    const manifestIssue = envelope.error.issues.find((i) => i.path[0] === "mediaManifest");
    if (manifestIssue) throw new JournalError(`The backup's media manifest is malformed (entry ${Number(manifestIssue.path[1] ?? 0) + 1}): nothing was restored.`);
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
  for (const name of Object.keys(BACKUP_TABLES) as BackupTableName[]) tables[name] ??= [];
  checkTradeContext(tables.tjTrades, problems);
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

  /* ------------------------- Migrate older formats ------------------------ */
  const migrations: string[] = [];
  if (version < 3 && tables.tjTrades.length) {
    tables.tjTrades = tables.tjTrades.map(withEntryModelList);
    migrations.push(`Format ${version}: each trade's single entry model becomes a one-item list; confluences, context timeframes and the size as typed start empty.`);
  }
  let manifest: MediaManifestEntry[] | null = doc.mediaManifest ?? null;
  if (version < 4) {
    manifest = null;
    if (tables.media.length) migrations.push(`Format ${version} has no media manifest: image files are checked for presence only, not by hash.`);
  } else if (manifest) {
    const ids = new Set(tables.media.map((m) => String(m.id)));
    const stray = manifest.filter((m) => !ids.has(m.id));
    if (stray.length) throw new JournalError(`The backup's media manifest lists ${stray.length} image(s) that have no image record in the file (first: ${stray[0].id}); it may be damaged.`);
  }

  return { version, exportedAt: doc.exportedAt ?? null, tables, mediaManifest: manifest, ignored: [...ignored].sort(), migrations };
}

/**
 * Trade context lists (backup format 3+): each must be a list of text, and the
 * size as typed an object with a unit, amount, currency and price (or empty).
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

/* ------------------------------ Definitions ------------------------------ */

type Top = Exclude<BackupTableName, TradeChildTable>;
type RefTable = "media" | "tjPropFirms" | "tjInstruments" | "tjAccounts" | "tjAccountPhases" | "tjStrategies" | "tjTags" | "tjImportBatches" | "tjTrades";

/** Reference columns per table → the table they point to. Media references are handled separately (missing images are dropped). */
const REFS: Partial<Record<BackupTableName, Record<string, RefTable>>> = {
  tjRuleTemplates: { firmId: "tjPropFirms" },
  tjAccounts: { firmId: "tjPropFirms" },
  tjAccountPhases: { accountId: "tjAccounts" },
  tjAccountSnapshots: { accountId: "tjAccounts", phaseId: "tjAccountPhases" },
  tjTransactions: { firmId: "tjPropFirms", accountId: "tjAccounts", phaseId: "tjAccountPhases" },
  tjImportBatches: { accountId: "tjAccounts" },
  tjTrades: { accountId: "tjAccounts", phaseId: "tjAccountPhases", instrumentId: "tjInstruments", importBatchId: "tjImportBatches" },
  tjForexDetails: { tradeId: "tjTrades" },
  tjCryptoDetails: { tradeId: "tjTrades" },
  tjTradeExecutions: { tradeId: "tjTrades" },
  tjTradeMedia: { tradeId: "tjTrades" },
  tjTradeStrategies: { tradeId: "tjTrades", strategyId: "tjStrategies" },
  tjTradeTags: { tradeId: "tjTrades", tagId: "tjTags" },
};
/** Single image references (set to empty when the image exists neither in the backup nor here). */
const MEDIA_REF: Partial<Record<BackupTableName, string>> = { tjPropFirms: "logoId", tjTransactions: "receiptId" };
/** Image id lists (unknown images are dropped from the list). */
const MEDIA_LIST: Partial<Record<BackupTableName, string>> = { tjStrategies: "referenceMedia", tjDailyJournals: "media" };

/** Natural keys: a clash on any of them, under a different id, is a conflict (or a duplicate when the content is identical). */
const NATURAL_KEYS: Partial<Record<Top, { label: string; key: (r: Row) => string | null }[]>> = {
  media: [{ label: "file", key: (r) => s(r.storageKey) }],
  tjPropFirms: [{ label: "slug", key: (r) => s(r.slug) }],
  tjInstruments: [{ label: "symbol", key: (r) => `${r.assetClass}|${r.symbol}|${r.marketType}` }],
  tjAccounts: [{ label: "slug", key: (r) => s(r.slug) }],
  tjAccountPhases: [{ label: "account and phase number", key: (r) => `${r.accountId}|${r.position}` }],
  tjStrategies: [{ label: "slug", key: (r) => `${r.kind}|${r.slug}` }],
  tjTags: [{ label: "slug", key: (r) => `${r.kind}|${r.slug}` }],
  tjTrades: [
    { label: "account and external id", key: (r) => (typeof r.externalId === "string" && r.externalId ? `${r.accountId}|${r.externalId}` : null) },
    { label: "slug", key: (r) => s(r.slug) },
  ],
  tjDailyJournals: [{ label: "day", key: (r) => `${r.assetClass}|${r.journalDate}` }],
  tjReviews: [
    { label: "period", key: (r) => `${r.kind}|${r.scope}|${r.periodStart}` },
    { label: "slug", key: (r) => s(r.slug) },
  ],
  tjFxRates: [{ label: "pair and date", key: (r) => `${r.fromCurrency}|${r.toCurrency}|${r.asOf}` }],
};
function s(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

const pkOf = (name: BackupTableName): string => (name === "tjSettings" ? "key" : "id");

function describe(name: BackupTableName, r: Row): string {
  const v = (k: string) => (r[k] === null || r[k] === undefined ? "" : String(r[k]));
  switch (name) {
    case "media":
      return v("filename") || v("storageKey");
    case "tjPropFirms":
    case "tjRuleTemplates":
    case "tjStrategies":
    case "tjTags":
      return v("name");
    case "tjInstruments":
      return v("symbol");
    case "tjAccounts":
      return v("nickname");
    case "tjAccountPhases":
      return v("name");
    case "tjAccountSnapshots":
      return r.takenAt instanceof Date ? `reading of ${r.takenAt.toISOString().slice(0, 10)}` : "reading";
    case "tjTransactions":
      return `${v("kind")} ${v("amount")} ${v("currency")} on ${v("occurredOn")}`;
    case "tjImportBatches":
      return v("filename") || "import";
    case "tjTrades":
      return `${v("slug")} (${v("direction")} on ${v("tradeDate")})`;
    case "tjDailyJournals":
      return `${v("assetClass")} journal ${v("journalDate")}`;
    case "tjReviews":
      return v("title") || v("slug");
    case "tjFxRates":
      return `${v("fromCurrency")}/${v("toCurrency")} on ${v("asOf")}`;
    case "tjSettings":
      return v("key");
    default:
      return v("id");
  }
}

/** A stable text form of a value for comparing records (dates as ISO, objects with sorted keys). */
function canon(v: unknown): string {
  if (v === undefined) return "u";
  if (v instanceof Date) return `d${v.toISOString()}`;
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
    .join(",")}}`;
}

/** Compares the columns the backup row carries (except updatedAt; and id/createdAt when matched by natural key). */
function sameContent(backup: Row, existing: Row, ignore: string[]): boolean {
  for (const [k, v] of Object.entries(backup)) {
    if (k === "updatedAt" || ignore.includes(k)) continue;
    if (canon(v) !== canon(existing[k])) return false;
  }
  return true;
}

/* --------------------------------- Plan ---------------------------------- */

export type Resolution = "mine" | "theirs";
export type RestoreMode = "add" | "resolve" | "replace";
export type RestoreOptions = {
  mode?: RestoreMode;
  /** For "resolve": the choice for every conflict without its own. Default "mine". */
  bulk?: Resolution;
  /** For "resolve": per conflict key (RestoreConflict.key). */
  resolutions?: Record<string, Resolution>;
  /** "replace" needs exactly "REPLACE". */
  confirm?: string;
};

export type RestoreConflict = {
  /** `${table}:${backup id}`; the key for a per-conflict resolution. */
  key: string;
  table: BackupTableName;
  label: string;
  /** The backup's record, in words. */
  backup: string;
  /** This journal's record it clashes with. */
  existing: string;
  reason: string;
};

type Kind = "new" | "duplicate" | "conflict";
type Item = { name: BackupTableName; index: number; row: Row; kind: Kind; target: string | null; conflict?: RestoreConflict; children?: Partial<Record<TradeChildTable, Row[]>> };

type Plan = {
  items: Item[];
  /** Child rows whose trade is not in the backup (only possible in a hand-edited file). */
  orphans: { name: TradeChildTable; index: number; row: Row }[];
  counts: Record<BackupTableName, { new: number; duplicate: number; conflict: number }>;
  conflicts: RestoreConflict[];
  ids: Record<RefTable, Map<string, string>>;
  notes: string[];
  /** Existing child rows per trade id (to compare and replace). */
  existingChildren: Map<string, Partial<Record<TradeChildTable, Row[]>>>;
  existingExecutionIds: Set<string>;
  /** A trade's child row → its row number in the backup (for error messages). */
  childIndex: WeakMap<Row, number>;
};

type Q = Tx | ReturnType<typeof db>;

async function planRestore(q: Q, parsed: ParsedBackup): Promise<Plan> {
  const t = parsed.tables;
  const ids = Object.fromEntries(
    (["media", "tjPropFirms", "tjInstruments", "tjAccounts", "tjAccountPhases", "tjStrategies", "tjTags", "tjImportBatches", "tjTrades"] as RefTable[]).map((n) => [n, new Map<string, string>()]),
  ) as Record<RefTable, Map<string, string>>;
  const counts = Object.fromEntries((Object.keys(BACKUP_TABLES) as BackupTableName[]).map((n) => [n, { new: 0, duplicate: 0, conflict: 0 }])) as Plan["counts"];
  const plan: Plan = { items: [], orphans: [], counts, conflicts: [], ids, notes: [], existingChildren: new Map(), existingExecutionIds: new Set(), childIndex: new WeakMap() };

  // Existing child rows, grouped by trade (one connection: read one after another).
  for (const name of TRADE_CHILD_TABLES) {
    const rows = (await q.select().from(BACKUP_TABLES[name] as PgTable)) as Row[];
    for (const r of rows) {
      const tradeId = String(r.tradeId);
      const bucket = plan.existingChildren.get(tradeId) ?? {};
      (bucket[name] ??= []).push(r);
      plan.existingChildren.set(tradeId, bucket);
      if (name === "tjTradeExecutions") plan.existingExecutionIds.add(String(r.id));
    }
  }

  const existingMediaIds = new Set(((await q.select({ id: schema.media.id }).from(schema.media)) as { id: string }[]).map((r) => r.id));
  /** Images that will exist after the restore (this journal's, plus the backup's new ones). */
  const knownMedia = new Set(existingMediaIds);
  const mapRef = (target: RefTable, value: unknown) => (typeof value === "string" ? (ids[target].get(value) ?? value) : value);
  const mediaOrNull = (value: unknown) => {
    const mapped = mapRef("media", value);
    return typeof mapped === "string" && knownMedia.has(mapped) ? mapped : null;
  };
  let droppedScreens = 0;

  /** The backup row with its references pointing at this journal's ids. */
  function remap(name: BackupTableName, raw: Row): Row | null {
    const r: Row = { ...raw };
    for (const [col, target] of Object.entries(REFS[name] ?? {})) if (col in r) r[col] = mapRef(target, r[col]);
    const mediaCol = MEDIA_REF[name];
    if (mediaCol && mediaCol in r) r[mediaCol] = r[mediaCol] === null ? null : mediaOrNull(r[mediaCol]);
    const listCol = MEDIA_LIST[name];
    if (listCol && Array.isArray(r[listCol])) r[listCol] = (r[listCol] as unknown[]).map(mediaOrNull).filter((x): x is string => !!x);
    if (name === "tjTradeMedia") {
      const m = mediaOrNull(r.mediaId);
      if (!m) {
        droppedScreens += 1;
        return null;
      }
      r.mediaId = m;
    }
    return r;
  }

  // Children of each backup trade (by backup trade id).
  const backupTradeIds = new Set(t.tjTrades.map((r) => String(r.id)));
  const childrenOf = new Map<string, { name: TradeChildTable; index: number; row: Row }[]>();
  for (const name of TRADE_CHILD_TABLES) {
    t[name].forEach((row, index) => {
      const tradeId = String(row.tradeId);
      if (backupTradeIds.has(tradeId)) childrenOf.set(tradeId, [...(childrenOf.get(tradeId) ?? []), { name, index, row }]);
      else plan.orphans.push({ name, index, row });
    });
  }

  for (const name of Object.keys(BACKUP_TABLES) as BackupTableName[]) {
    if ((TRADE_CHILD_TABLES as readonly string[]).includes(name)) continue;
    const top = name as Top;
    const pk = pkOf(name);
    const existing = (await q.select().from(BACKUP_TABLES[name] as PgTable)) as Row[];
    const byPk = new Map(existing.map((r) => [String(r[pk]), r]));
    const keyDefs = NATURAL_KEYS[top] ?? [];
    const byKey = keyDefs.map((def) => {
      const m = new Map<string, Row>();
      for (const r of existing) {
        const k = def.key(r);
        if (k) m.set(k, r);
      }
      return m;
    });

    t[name].forEach((raw, index) => {
      const row = remap(name, raw)!;
      const backupPk = String(raw[pk]);
      let children: Item["children"];
      if (name === "tjTrades") {
        children = {};
        for (const c of childrenOf.get(backupPk) ?? []) {
          const child = remap(c.name, c.row);
          if (child) {
            plan.childIndex.set(child, c.index);
            (children[c.name] ??= []).push(child);
          }
        }
      }
      const fingerprintChildren = (tradeId: string) => childFingerprint(plan.existingChildren.get(tradeId) ?? {});

      let kind: Kind = "new";
      let target: string | null = null;
      let match: Row | undefined = byPk.get(backupPk);
      let reason = "";
      if (match) {
        target = backupPk;
        const same = sameContent(row, match, []) && (name !== "tjTrades" || childFingerprint(children!) === fingerprintChildren(backupPk));
        kind = same ? "duplicate" : "conflict";
        reason = "same id, different content";
      } else {
        for (let k = 0; k < keyDefs.length; k += 1) {
          const key = keyDefs[k].key(row);
          const hit = key ? byKey[k].get(key) : undefined;
          if (!hit) continue;
          match = hit;
          target = String(hit[pk]);
          const same = sameContent(row, hit, ["id", "createdAt"]) && (name !== "tjTrades" || childFingerprint(children!) === fingerprintChildren(target));
          kind = same ? "duplicate" : "conflict";
          reason = `same ${keyDefs[k].label} as a different record here`;
          break;
        }
      }

      if (name in ids) ids[name as RefTable].set(backupPk, target ?? backupPk);
      if (name === "media" && kind === "new") knownMedia.add(backupPk);
      counts[name][kind] += 1;
      const item: Item = { name, index, row, kind, target, children };
      if (kind === "conflict") {
        item.conflict = {
          key: `${name}:${backupPk}`,
          table: name,
          label: BACKUP_TABLE_LABELS[name],
          backup: describe(name, row),
          existing: describe(name, match!),
          reason,
        };
        plan.conflicts.push(item.conflict);
      }
      plan.items.push(item);
    });

    // Child tables count with their trade.
    if (name === "tjTrades") {
      for (const it of plan.items.filter((i) => i.name === "tjTrades")) {
        for (const [child, rows] of Object.entries(it.children ?? {}) as [TradeChildTable, Row[]][]) counts[child][it.kind] += rows.length;
      }
    }
  }

  for (const o of plan.orphans) counts[o.name].new += 1;
  if (droppedScreens) plan.notes.push(`${droppedScreens} screenshot link(s) point to images that aren't in the backup or this journal; they are left out.`);
  if (plan.orphans.length) plan.notes.push(`${plan.orphans.length} trade detail/link row(s) belong to trades that aren't in the backup; they are added only if their trade exists here.`);
  return plan;
}

/** Child rows in a comparable form (trade id and fill ids left out). */
function childFingerprint(children: Partial<Record<TradeChildTable, Row[]>>): string {
  return TRADE_CHILD_TABLES.map((name) =>
    (children[name] ?? [])
      .map((r) => {
        const { tradeId: _t, id: _id, ...rest } = r;
        return canon(rest);
      })
      .sort()
      .join(";"),
  ).join("|");
}

/* ------------------------------ Media check ------------------------------ */

export type MediaCheck = {
  /** Image records in the backup. */
  total: number;
  /** File present here and its hash matches the manifest. */
  ok: number;
  /** File present, but the backup has no hash to check it against (format 1–3, or unreadable at backup time). */
  unverified: number;
  /** No file in storage for the record: only its metadata is restored. Restore the media archive to bring the files back. */
  metadataOnly: { id: string; filename: string }[];
  /** A file is present but its bytes differ from the backup's hash. */
  mismatched: { id: string; filename: string }[];
};

/** Validates the manifest against this journal's storage (reads each file once). */
async function checkMedia(parsed: ParsedBackup, ids: Map<string, string>, q: Q): Promise<MediaCheck> {
  const out: MediaCheck = { total: parsed.tables.media.length, ok: 0, unverified: 0, metadataOnly: [], mismatched: [] };
  if (!out.total) return out;
  const manifest = new Map((parsed.mediaManifest ?? []).map((m) => [m.id, m]));
  const targets = [...new Set(parsed.tables.media.map((m) => ids.get(String(m.id)) ?? String(m.id)))];
  const existing = new Map(
    ((await q.select({ id: schema.media.id, storageKey: schema.media.storageKey }).from(schema.media).where(inArray(schema.media.id, targets))) as { id: string; storageKey: string }[]).map((r) => [
      r.id,
      r.storageKey,
    ]),
  );
  const store = storage();
  for (const m of parsed.tables.media) {
    const id = String(m.id);
    const target = ids.get(id) ?? id;
    const key = existing.get(target) ?? String(m.storageKey);
    const entry = manifest.get(id);
    const bytes = await store.get(key).catch(() => null);
    const filename = String(m.filename ?? id);
    if (!bytes) out.metadataOnly.push({ id, filename });
    else if (!entry?.sha256) out.unverified += 1;
    else if (sha256Hex(bytes) !== entry.sha256.toLowerCase()) out.mismatched.push({ id, filename });
    else out.ok += 1;
  }
  return out;
}

/* ------------------------------- Preview --------------------------------- */

export type RestorePreview = {
  version: number;
  exportedAt: string | null;
  counts: { table: BackupTableName; label: string; rows: number; new: number; duplicate: number; conflict: number }[];
  trades: { forex: number; crypto: number; netByCurrency: Record<string, number> };
  conflicts: RestoreConflict[];
  media: MediaCheck;
  /** Whether this journal already holds records (accounts, trades…); a restore then adds to them. */
  journalHasData: boolean;
  /** Kept for older callers; a backup is no longer refused because the journal holds data. */
  blockers: string[];
  notes: string[];
  migrations: string[];
  ignored: string[];
  canRestore: boolean;
};

export async function previewRestore(parsed: ParsedBackup): Promise<RestorePreview> {
  const q = db();
  const plan = await planRestore(q, parsed);
  const media = await checkMedia(parsed, plan.ids.media, q);
  return summarize(parsed, plan, media, await hasData(q));
}

const DATA_TABLES: BackupTableName[] = ["tjAccounts", "tjTrades", "tjTransactions", "tjDailyJournals", "tjReviews"];

async function hasData(q: Q): Promise<boolean> {
  for (const name of DATA_TABLES) {
    const rows = await q
      .select({ one: (BACKUP_TABLES[name] as typeof schema.tjAccounts).id })
      .from(BACKUP_TABLES[name] as PgTable)
      .limit(1);
    if (rows.length) return true;
  }
  return false;
}

function summarize(parsed: ParsedBackup, plan: Plan, media: MediaCheck, journalHasData: boolean): RestorePreview {
  let forex = 0;
  let crypto = 0;
  for (const tr of parsed.tables.tjTrades) {
    if (tr.assetClass === "forex") forex += 1;
    else crypto += 1;
  }
  const netByCurrency = totalsByKey(parsed.tables.tjTrades, (tr) => String(tr.currency), (tr) => (typeof tr.netPnl === "number" ? tr.netPnl : null));
  const notes = [...plan.notes];
  if (media.metadataOnly.length) notes.push(`${media.metadataOnly.length} image(s) have no file in this journal's storage: they are restored as metadata only. Restore the media archive to bring the files back.`);
  if (media.mismatched.length) notes.push(`${media.mismatched.length} image file(s) here differ from the backup's hash (${media.mismatched.slice(0, 3).map((m) => m.filename).join(", ")}…). They are left as they are.`);
  return {
    version: parsed.version,
    exportedAt: parsed.exportedAt,
    counts: (Object.keys(BACKUP_TABLES) as BackupTableName[]).map((table) => ({ table, label: BACKUP_TABLE_LABELS[table], rows: parsed.tables[table].length, ...plan.counts[table] })),
    trades: { forex, crypto, netByCurrency },
    conflicts: plan.conflicts,
    media,
    journalHasData,
    blockers: [],
    notes,
    migrations: parsed.migrations,
    ignored: parsed.ignored,
    canRestore: true,
  };
}

/* ------------------------------- Restore --------------------------------- */

type Tally = Partial<Record<BackupTableName, number>>;
export type RestoreResult = {
  mode: RestoreMode;
  inserted: Tally;
  /** Existing records replaced by the backup's version ("theirs"). */
  updated: Tally;
  /** Exact duplicates, not touched. */
  skippedDuplicates: Tally;
  /** Conflicts where this journal's version was kept. */
  keptMine: Tally;
  /** Rows wiped first (replace mode only). */
  wiped: Tally;
  media: MediaCheck;
  notes: string[];
  /** Table → label, for showing the counts. */
  labels: Record<BackupTableName, string>;
};

/** A failure with the exact place: the whole restore is rolled back. */
export class RestoreFailure extends JournalError {}

function pgReason(err: unknown): string {
  const pgErr = typeof err === "object" && err && !("code" in err) && "cause" in err ? (err as { cause: unknown }).cause : err;
  if (typeof pgErr === "object" && pgErr && "code" in pgErr) {
    const e = pgErr as { code?: string; constraint?: string; detail?: string; message?: string };
    if (e.code === "23503") return `it refers to a record that isn't in the backup or this journal (${e.detail ?? e.constraint ?? "a reference"})`;
    if (e.code === "23505") return `it clashes with an existing record (${e.detail ?? e.constraint ?? "a unique value"})`;
    if (e.code === "23502") return `a required value is missing (${e.message ?? ""})`;
    return e.detail ?? e.message ?? "the database refused it";
  }
  return err instanceof Error ? err.message : "the database refused it";
}

function failAt(name: BackupTableName, index: number | null, row: Row, err: unknown): never {
  if (err instanceof JournalError) throw err;
  const where = index === null ? BACKUP_TABLE_LABELS[name] : `${BACKUP_TABLE_LABELS[name]} row ${index + 1}`;
  const id = row[pkOf(name)] ?? row.tradeId;
  throw new RestoreFailure(`Nothing was restored. ${where}${id ? ` (${String(id)})` : ""} failed: ${pgReason(err)}.`);
}

/** Inserts in chunks inside savepoints; when a chunk fails, finds the exact row, then aborts the whole restore. */
async function insertRows(tx: Tx, name: BackupTableName, rows: { index: number | null; row: Row }[]) {
  const table = BACKUP_TABLES[name] as PgTable;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    try {
      await tx.transaction(async (sp) => {
        await sp.insert(table).values(chunk.map((c) => c.row) as never);
      });
    } catch (chunkErr) {
      for (const c of chunk) {
        try {
          await tx.transaction(async (sp) => {
            await sp.insert(table).values(c.row as never);
          });
        } catch (err) {
          failAt(name, c.index, c.row, err);
        }
      }
      failAt(name, null, chunk[0].row, chunkErr);
    }
  }
}

async function updateRow(tx: Tx, name: BackupTableName, index: number, target: string, row: Row) {
  const table = BACKUP_TABLES[name] as PgTable;
  const pk = pkOf(name);
  const values: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === pk || k === "createdAt" || k === "updatedAt") continue;
    // A trade's slug is its address here; the backup's version keeps this journal's slug.
    if (name === "tjTrades" && k === "slug") continue;
    values[k] = v;
  }
  if (!Object.keys(values).length) return;
  try {
    await tx.transaction(async (sp) => {
      await sp
        .update(table)
        .set(values as never)
        .where(eq(getTableColumns(table)[pk], target));
    });
  } catch (err) {
    failAt(name, index, row, err);
  }
}

/** Wipes the journal tables (newest dependants first). Image records stay, so no stored file loses its record. */
async function wipeJournal(tx: Tx): Promise<Tally> {
  const wiped: Tally = {};
  const order = (Object.keys(BACKUP_TABLES) as BackupTableName[]).filter((n) => n !== "media").reverse();
  for (const name of order) {
    const res = await tx.delete(BACKUP_TABLES[name] as PgTable).returning();
    if (res.length) wiped[name] = res.length;
  }
  return wiped;
}

export async function restoreBackup(parsed: ParsedBackup, options: RestoreOptions = {}): Promise<RestoreResult> {
  const mode: RestoreMode = options.mode ?? "add";
  if (mode === "replace" && options.confirm !== "REPLACE") {
    throw new JournalError("Replacing everything needs the word REPLACE typed to confirm. Nothing was changed.");
  }
  const bulk: Resolution = mode === "resolve" ? (options.bulk ?? "mine") : mode === "replace" ? "theirs" : "mine";
  const choose = (key: string): Resolution => (mode === "resolve" ? (options.resolutions?.[key] ?? bulk) : bulk);

  const result = await db().transaction(async (tx) => {
    const wiped = mode === "replace" ? await wipeJournal(tx) : {};
    const plan = await planRestore(tx, parsed);
    const out: RestoreResult = { mode, inserted: {}, updated: {}, skippedDuplicates: {}, keptMine: {}, wiped, media: { total: 0, ok: 0, unverified: 0, metadataOnly: [], mismatched: [] }, notes: [...plan.notes], labels: BACKUP_TABLE_LABELS };
    const add = (tally: Tally, name: BackupTableName, n = 1) => {
      if (n) tally[name] = (tally[name] ?? 0) + n;
    };

    const byTable = new Map<BackupTableName, Item[]>();
    for (const it of plan.items) byTable.set(it.name, [...(byTable.get(it.name) ?? []), it]);

    for (const name of Object.keys(BACKUP_TABLES) as BackupTableName[]) {
      if ((TRADE_CHILD_TABLES as readonly string[]).includes(name)) continue;
      const items = byTable.get(name) ?? [];
      const inserts: { index: number; row: Row }[] = [];
      const childInserts: Partial<Record<TradeChildTable, { index: number | null; row: Row }[]>> = {};
      const replaceChildrenOf: string[] = [];

      for (const it of items) {
        const childCount = Object.values(it.children ?? {}).reduce((n, rows) => n + rows.length, 0);
        const queueChildren = (tradeId: string) => {
          for (const [child, rows] of Object.entries(it.children ?? {}) as [TradeChildTable, Row[]][]) {
            for (const r of rows) {
              const row: Row = { ...r, tradeId };
              if (child === "tjTradeExecutions" && plan.existingExecutionIds.has(String(row.id))) row.id = crypto.randomUUID();
              (childInserts[child] ??= []).push({ index: plan.childIndex.get(r) ?? null, row });
              add(out.inserted, child);
            }
          }
        };
        if (it.kind === "new") {
          inserts.push({ index: it.index, row: it.row });
          add(out.inserted, name);
          if (name === "tjTrades") queueChildren(String(it.row.id));
        } else if (it.kind === "duplicate") {
          add(out.skippedDuplicates, name);
          if (childCount) for (const [child, rows] of Object.entries(it.children ?? {})) add(out.skippedDuplicates, child as BackupTableName, rows.length);
        } else if (choose(it.conflict!.key) === "mine") {
          add(out.keptMine, name);
          if (childCount) for (const [child, rows] of Object.entries(it.children ?? {})) add(out.keptMine, child as BackupTableName, rows.length);
        } else {
          await updateRow(tx, name, it.index, it.target!, it.row);
          add(out.updated, name);
          if (name === "tjTrades") {
            replaceChildrenOf.push(it.target!);
            for (const e of plan.existingChildren.get(it.target!)?.tjTradeExecutions ?? []) plan.existingExecutionIds.delete(String(e.id));
            queueChildren(it.target!);
          }
        }
      }

      await insertRows(tx, name, inserts);
      if (name === "tjTrades") {
        if (replaceChildrenOf.length) {
          for (const child of TRADE_CHILD_TABLES) {
            const table = BACKUP_TABLES[child] as typeof schema.tjTradeTags;
            await tx.delete(table).where(inArray(table.tradeId, replaceChildrenOf));
          }
        }
        for (const child of TRADE_CHILD_TABLES) await insertRows(tx, child, childInserts[child] ?? []);
        // Detail/link rows whose trade isn't in the backup: added when their trade exists and the row is new.
        await insertOrphans(tx, plan, out.inserted);
      }
    }

    out.media = await checkMedia(parsed, plan.ids.media, tx);
    if (out.media.metadataOnly.length) out.notes.push(`${out.media.metadataOnly.length} image(s) were restored as metadata only (no file in storage). Restore the media archive to bring the files back.`);
    if (out.media.mismatched.length) out.notes.push(`${out.media.mismatched.length} image file(s) here differ from the backup's hash; they were left as they are.`);
    return out;
  });
  return result;
}

async function insertOrphans(tx: Tx, plan: Plan, inserted: Tally) {
  if (!plan.orphans.length) return;
  for (const o of plan.orphans) {
    const row: Row = { ...o.row, tradeId: plan.ids.tjTrades.get(String(o.row.tradeId)) ?? o.row.tradeId };
    const existing = plan.existingChildren.get(String(row.tradeId))?.[o.name] ?? [];
    const exists =
      o.name === "tjTradeExecutions"
        ? plan.existingExecutionIds.has(String(row.id))
        : o.name === "tjForexDetails" || o.name === "tjCryptoDetails"
          ? existing.length > 0
          : existing.some((e) => (o.name === "tjTradeMedia" ? e.mediaId === row.mediaId : o.name === "tjTradeStrategies" ? e.strategyId === row.strategyId : e.tagId === row.tagId));
    if (exists) continue;
    await insertRows(tx, o.name, [{ index: o.index, row }]);
    inserted[o.name] = (inserted[o.name] ?? 0) + 1;
  }
}

/** Whether a complete backup was downloaded within the last `minutes` (replace mode requires one). */
export async function recentBackupDownloaded(minutes = 60): Promise<boolean> {
  const since = new Date(Date.now() - minutes * 60_000);
  const [row] = await db()
    .select({ id: schema.activityLog.id })
    .from(schema.activityLog)
    .where(and(eq(schema.activityLog.entityType, "backup_download"), gte(schema.activityLog.createdAt, since)))
    .orderBy(desc(schema.activityLog.createdAt))
    .limit(1);
  return !!row;
}

/* ------------------------------ Media archive ----------------------------- */

export type MediaArchiveResult = {
  /** Files written to storage. */
  written: number;
  /** Already in storage with the same bytes. */
  alreadyPresent: number;
  /** Hash in the archive doesn't match its bytes: not written. */
  hashMismatch: string[];
  /** Archive item has no image record here (restore the backup first): not written. */
  noRecord: string[];
  /** A different file already sits at that record's place: kept, not overwritten. */
  keptExisting: string[];
  /** Type or size differs from the image record: not written. */
  invalid: { id: string; reason: string }[];
  /** Ids listed as missing when the archive was made. */
  missingInArchive: string[];
};

const archiveItemSchema = z.object({
  id: z.uuid(),
  mime: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  base64: z.string(),
});

/**
 * Restores image files from a media archive (export.ts buildMediaArchiveStream),
 * read line by line so the archive is never held in memory at once. Each
 * file is hash-checked and written through lib/storage to the place its image
 * record names. A file already present is never overwritten.
 */
export async function restoreMediaArchive(lines: AsyncIterable<string>): Promise<MediaArchiveResult> {
  const out: MediaArchiveResult = { written: 0, alreadyPresent: 0, hashMismatch: [], noRecord: [], keptExisting: [], invalid: [], missingInArchive: [] };
  const store = storage();
  let state: "header" | "items" | "done" = "header";
  let lineNo = 0;
  for await (const rawLine of lines) {
    lineNo += 1;
    const line = rawLine.trim();
    if (!line) continue;
    if (state === "header") {
      if (!line.endsWith('"items":[')) throw new JournalError("This file isn't a Journal media archive (it should start with the archive header).");
      let header: unknown;
      try {
        header = JSON.parse(`${line}]}`);
      } catch {
        throw new JournalError("This file isn't a Journal media archive (its header couldn't be read).");
      }
      const h = header as { format?: unknown; version?: unknown };
      if (h.format !== MEDIA_ARCHIVE_FORMAT) throw new JournalError("This file isn't a Journal media archive.");
      if (typeof h.version !== "number" || h.version > 1) throw new JournalError("This media archive was made by a newer version of the journal.");
      state = "items";
      continue;
    }
    if (state === "items" && line.startsWith("]")) {
      try {
        const tail = JSON.parse(`{${line.slice(2)}`) as { missing?: unknown };
        if (Array.isArray(tail.missing)) out.missingInArchive = tail.missing.filter((x): x is string => typeof x === "string");
      } catch {
        /* the list of files missing at export time is informational */
      }
      state = "done";
      continue;
    }
    if (state !== "items") continue;
    let item: z.infer<typeof archiveItemSchema>;
    try {
      item = archiveItemSchema.parse(JSON.parse(line.endsWith(",") ? line.slice(0, -1) : line));
    } catch {
      throw new JournalError(`The media archive is damaged at line ${lineNo}; files before it were restored, nothing after it.`);
    }
    await restoreOneFile(item, store, out);
  }
  if (state !== "done") throw new JournalError("The media archive ended early (it may be cut off); every complete file in it was restored.");
  return out;
}

async function restoreOneFile(item: z.infer<typeof archiveItemSchema>, store: ReturnType<typeof storage>, out: MediaArchiveResult) {
  const bytes = Buffer.from(item.base64, "base64");
  if (sha256Hex(bytes) !== item.sha256.toLowerCase()) {
    out.hashMismatch.push(item.id);
    return;
  }
  const [record] = await db().select().from(schema.media).where(eq(schema.media.id, item.id)).limit(1);
  if (!record) {
    out.noRecord.push(item.id);
    return;
  }
  if (record.mimeType !== item.mime) {
    out.invalid.push({ id: item.id, reason: `type ${item.mime} doesn't match the record's ${record.mimeType}` });
    return;
  }
  if (record.sizeBytes > 0 && record.sizeBytes !== bytes.length) {
    out.invalid.push({ id: item.id, reason: `size ${bytes.length} doesn't match the record's ${record.sizeBytes} bytes` });
    return;
  }
  const current = await store.get(record.storageKey).catch(() => null);
  if (current) {
    if (sha256Hex(current) === item.sha256.toLowerCase()) out.alreadyPresent += 1;
    else out.keptExisting.push(item.id);
    return;
  }
  await store.put(record.storageKey, bytes, record.mimeType);
  out.written += 1;
}

/** Splits a byte stream into text lines without holding more than one line at a time. */
export async function* streamLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      yield buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer) yield buffer;
}
