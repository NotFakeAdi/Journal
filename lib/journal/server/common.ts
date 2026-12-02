import "server-only";
import { eq } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";
import { db, schema, type Database } from "@/db";
import { logActivity } from "@/lib/activity";
import { TAGS } from "@/lib/cache";
import { invalidate } from "@/lib/revalidate";
import { slugify } from "@/lib/slug";
import { type JournalSettings, journalSettingsSchema, parseJournalSettings } from "../settings-schema";

/**
 * Shared server plumbing for the trading journal: action results, error
 * mapping, cache invalidation, activity logging, settings and slugs.
 * Every Server Action in lib/journal/actions/* calls requireOwner() first.
 */

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string; field?: string };

/** A user-facing failure (shown as is), optionally tied to a form field. */
export class JournalError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "JournalError";
  }
}

export function failure(err: unknown): { ok: false; error: string; field?: string } {
  if (err instanceof JournalError) return { ok: false, error: err.message, field: err.field };
  if (err instanceof z.ZodError) {
    const issue = err.issues[0];
    return { ok: false, error: issue?.message ?? "Invalid input.", field: issue?.path.map(String).join(".") || undefined };
  }
  if (err instanceof Error && err.name === "UnauthorizedError") {
    return { ok: false, error: "Your session has expired. Sign in again in another tab, then retry." };
  }
  // Foreign-key restrict: something still uses the row.
  if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "23503") {
    return { ok: false, error: "This is still used by other records (trades, phases or transactions). Archive or deactivate it instead." };
  }
  if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "23505") {
    return { ok: false, error: "Something with the same name or date already exists." };
  }
  console.error(err);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** After any journal write: public journal pages and admin reads refresh. */
export function invalidateJournal() {
  invalidate([TAGS.journal]);
}

export async function logJournal(userId: string, summary: string, entityType: string, entityId?: string | null) {
  await logActivity({ userId, action: "journal.changed", entityType, entityId: entityId ?? null, summary });
}

/** A URL-safe slug that is unique in `exists`, adding -2, -3 … when needed. */
export async function uniqueSlug(base: string, exists: (slug: string) => Promise<boolean>, fallback = "item"): Promise<string> {
  const root = slugify(base).slice(0, 80) || fallback;
  for (let i = 1; i < 500; i += 1) {
    const candidate = i === 1 ? root : `${root}-${i}`;
    if (!(await exists(candidate))) return candidate;
  }
  return `${root}-${crypto.randomUUID().slice(0, 8)}`;
}

/* ------------------------------- Settings ------------------------------- */

const SETTINGS_KEY = "journal";

/** Uncached (admin). */
export async function loadJournalSettings(): Promise<JournalSettings> {
  const [row] = await db().select().from(schema.tjSettings).where(eq(schema.tjSettings.key, SETTINGS_KEY)).limit(1);
  return parseJournalSettings(row?.value);
}

/** The saved breakeven thresholds, for every summarize()/outcome() call, so all pages classify trades alike. */
export async function loadMetricOptions(): Promise<{ breakevenR: number; breakevenAmount: number }> {
  const { breakevenR, breakevenAmount } = await loadJournalSettings();
  return { breakevenR, breakevenAmount };
}

/** Cached. */
export async function getJournalSettings(): Promise<JournalSettings> {
  "use cache";
  cacheLife("max");
  cacheTag(TAGS.journal);
  return loadJournalSettings();
}

export async function saveJournalSettings(value: unknown): Promise<JournalSettings> {
  const parsed = journalSettingsSchema.parse(value);
  await db()
    .insert(schema.tjSettings)
    .values({ key: SETTINGS_KEY, value: parsed })
    .onConflictDoUpdate({ target: schema.tjSettings.key, set: { value: parsed, updatedAt: new Date() } });
  return parsed;
}

/** "2026-11-21" for a Date or ISO string; null for nothing. */
export function toDateKey(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return (value instanceof Date ? value.toISOString() : value).slice(0, 10);
}
