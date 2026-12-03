"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireOwner } from "@/lib/auth/dal";
import { ASSET_CLASSES } from "../constants";
import { duplicateKey, findDuplicateIndices } from "../import/duplicates";
import { parseCsv } from "../import/csv";
import { mapRows, type ColumnMapping, type ParsedTradeRow } from "../import/mapping";
import { DATE_FORMATS, IMPORT_PRESETS, type DateFormat, type ImportPresetId } from "../import/presets";
import { resolveForexSymbol } from "../import/symbols";
import { type ActionResult, failure, invalidateJournal, logJournal } from "../server/common";
import { commitImportBatch, deletedDuplicateMessage, loadDeletedDupKeys, loadExistingDupKeys, rollbackImportBatch } from "../server/import";

const MAX_CSV_CHARS = 2 * 1024 * 1024;
const presetIds = IMPORT_PRESETS.map((p) => p.id) as [string, ...string[]];
const dateFormatIds = DATE_FORMATS.map((d) => d.id) as [string, ...string[]];

const wizardInput = z.object({
  assetClass: z.enum(ASSET_CLASSES),
  accountId: z.uuid(),
  phaseId: z.uuid().nullable().default(null),
  presetId: z.enum(presetIds),
  mapping: z.record(z.string(), z.string()).default({}),
  dateFormat: z.enum(dateFormatIds),
  timeZone: z.string().min(1),
  csvText: z.string().max(MAX_CSV_CHARS, "The file is larger than 2 MB. Split it and import in parts."),
  filename: z.string().trim().max(200).default("import.csv"),
});

/**
 * Forex rows are imported only when their symbol matches one of the configured,
 * active Forex pairs (broker suffixes like "EURUSD.raw" are recognised). Anything
 * else is skipped and listed — never created, never priced with another pair's spec.
 */
async function forexSymbolResolver() {
  const pairs = await db()
    .select({ symbol: schema.tjInstruments.symbol })
    .from(schema.tjInstruments)
    .where(and(eq(schema.tjInstruments.assetClass, "forex"), eq(schema.tjInstruments.active, true)));
  const symbols = pairs.map((p) => p.symbol.toUpperCase());
  return (raw: string | null): { ok: true; symbol: string | null } | { ok: false; reason: string } => {
    if (!raw) {
      if (symbols.length === 1) return { ok: true, symbol: symbols[0] };
      return { ok: false, reason: "No symbol in this row. Map the Symbol column so each row can be matched to a Forex pair." };
    }
    const symbol = resolveForexSymbol(raw, symbols);
    if (symbol) return { ok: true, symbol };
    return { ok: false, reason: `Symbol "${raw}" is not one of your active Forex pairs. Add it under Instruments, then import again.` };
  };
}

async function mapOf(input: z.infer<typeof wizardInput>) {
  const { headers, rows } = parseCsv(input.csvText);
  const preset = IMPORT_PRESETS.find((p) => p.id === input.presetId);
  const result = mapRows(headers, rows, input.mapping as ColumnMapping, {
    dateFormat: input.dateFormat as DateFormat,
    timeZone: input.timeZone,
    onlySymbol: preset?.onlySymbol,
    resolveSymbol: input.assetClass === "forex" ? await forexSymbolResolver() : undefined,
  });
  return { headers, totalRows: rows.length, ...result };
}

export type ImportPreview = {
  headers: string[];
  totalRows: number;
  parsed: (ParsedTradeRow & { duplicate: boolean })[];
  errors: { row: number; field?: string; message: string }[];
  skipped: { row: number; reason: string }[];
  duplicateCount: number;
};

export async function previewImportAction(input: z.input<typeof wizardInput>): Promise<ActionResult<ImportPreview>> {
  try {
    await requireOwner();
    const data = wizardInput.parse(input);
    const mapped = await mapOf(data);
    const [existingKeys, deletedKeys] = await Promise.all([loadExistingDupKeys(data.accountId), loadDeletedDupKeys(data.accountId)]);
    const candidates = mapped.parsed.map((p) => ({ accountId: data.accountId, externalId: p.externalId, openedAt: (p.openedAt as Date).toISOString(), entryPrice: p.entryPrice as number, quantity: p.quantity as number }));
    const dupIndices = findDuplicateIndices(candidates, existingKeys);
    // Rows matching a trade in Recently deleted are shown as errors here, exactly as the commit will report them.
    const deletedErrors: { row: number; message: string }[] = [];
    const deletedIndices = new Set<number>();
    candidates.forEach((c, i) => {
      const label = deletedKeys.get(duplicateKey(c));
      if (label) {
        deletedIndices.add(i);
        deletedErrors.push({ row: mapped.parsed[i].row, message: deletedDuplicateMessage(label) });
      }
    });
    return {
      ok: true,
      data: {
        headers: mapped.headers,
        totalRows: mapped.totalRows,
        parsed: mapped.parsed.map((p, i) => ({ ...p, duplicate: dupIndices.has(i) && !deletedIndices.has(i) })),
        errors: [...mapped.errors, ...deletedErrors],
        skipped: mapped.skipped,
        duplicateCount: [...dupIndices].filter((i) => !deletedIndices.has(i)).length,
      },
    };
  } catch (err) {
    return failure(err);
  }
}

export async function commitImportAction(input: z.input<typeof wizardInput>): Promise<ActionResult<{ batchId: string; created: number; duplicates: number; errors: number }>> {
  try {
    const { user } = await requireOwner();
    const data = wizardInput.parse(input);
    const [account] = await db().select({ assetClass: schema.tjAccounts.assetClass }).from(schema.tjAccounts).where(eq(schema.tjAccounts.id, data.accountId)).limit(1);
    if (!account) return { ok: false, error: "Choose an account." };
    if (account.assetClass !== data.assetClass) return { ok: false, error: `That account is a ${account.assetClass} account.` };

    const mapped = await mapOf(data);
    const result = await commitImportBatch({
      assetClass: data.assetClass,
      accountId: data.accountId,
      phaseId: data.phaseId,
      format: data.presetId as ImportPresetId,
      filename: data.filename,
      rows: mapped.parsed,
      mappingErrors: mapped.errors,
      skippedCount: mapped.skipped.length,
    });

    invalidateJournal();
    await logJournal(user.id, `Imported ${result.created} trade(s) (${result.duplicates} duplicate, ${result.errors} error) from "${data.filename}"`, "import_batch", result.batchId);
    return { ok: true, data: { batchId: result.batchId, created: result.created, duplicates: result.duplicates, errors: result.errors } };
  } catch (err) {
    return failure(err);
  }
}

export async function rollbackImportAction(batchId: string): Promise<ActionResult<{ removed: number }>> {
  try {
    const { user } = await requireOwner();
    const parsedId = z.uuid().parse(batchId);
    const result = await rollbackImportBatch(parsedId);
    invalidateJournal();
    await logJournal(user.id, `Removed an import batch (${result.removed} trade(s))`, "import_batch", parsedId);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}
