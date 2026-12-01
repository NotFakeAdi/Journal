import "server-only";
import { count, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { publicMediaUrl } from "@/lib/storage";
import { JournalError, uniqueSlug } from "./common";

/**
 * Prop firms: the catalogue of challenge providers. Referenced by id from
 * accounts, phases (via rule template provenance) and transactions, so
 * renaming one never rewrites history, and deleting one is blocked while
 * accounts or transactions still point at it.
 */

export type FirmInput = {
  name: string;
  website: string;
  logoId: string | null;
  description: string;
  notes: string;
  active: boolean;
};

export type FirmRow = {
  id: string;
  name: string;
  slug: string;
  website: string;
  logoId: string | null;
  logoUrl: string | null;
  description: string;
  notes: string;
  active: boolean;
  accountsCount: number;
  createdAt: string;
};

export async function listFirms(): Promise<FirmRow[]> {
  const rows = await db()
    .select({
      id: schema.tjPropFirms.id,
      name: schema.tjPropFirms.name,
      slug: schema.tjPropFirms.slug,
      website: schema.tjPropFirms.website,
      logoId: schema.tjPropFirms.logoId,
      description: schema.tjPropFirms.description,
      notes: schema.tjPropFirms.notes,
      active: schema.tjPropFirms.active,
      createdAt: schema.tjPropFirms.createdAt,
    })
    .from(schema.tjPropFirms)
    .orderBy(schema.tjPropFirms.name);

  const counts = await db()
    .select({ firmId: schema.tjAccounts.firmId, n: count() })
    .from(schema.tjAccounts)
    .groupBy(schema.tjAccounts.firmId);
  const byFirm = new Map(counts.filter((c) => c.firmId).map((c) => [c.firmId as string, Number(c.n)]));

  const ids = [...new Set(rows.map((r) => r.logoId).filter((id): id is string => !!id))];
  const logos = ids.length
    ? await db().select({ id: schema.media.id, storageKey: schema.media.storageKey }).from(schema.media).where(inArray(schema.media.id, ids))
    : [];
  const logoUrl = new Map(logos.map((m) => [m.id, publicMediaUrl(m.storageKey)]));

  return rows.map((r) => ({
    ...r,
    logoUrl: r.logoId ? (logoUrl.get(r.logoId) ?? null) : null,
    accountsCount: byFirm.get(r.id) ?? 0,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getFirm(id: string) {
  const [row] = await db().select().from(schema.tjPropFirms).where(eq(schema.tjPropFirms.id, id)).limit(1);
  return row ?? null;
}

export async function createFirm(input: FirmInput): Promise<{ id: string; name: string }> {
  const slug = await uniqueSlug(input.name, async (slug) => {
    const [row] = await db().select({ id: schema.tjPropFirms.id }).from(schema.tjPropFirms).where(eq(schema.tjPropFirms.slug, slug)).limit(1);
    return !!row;
  }, "firm");
  const [row] = await db()
    .insert(schema.tjPropFirms)
    .values({ name: input.name, slug, website: input.website, logoId: input.logoId, description: input.description, notes: input.notes, active: input.active })
    .returning({ id: schema.tjPropFirms.id, name: schema.tjPropFirms.name });
  return row;
}

/** Renaming keeps the original slug: it is only an internal uniqueness key, never a public URL. */
export async function updateFirm(id: string, input: FirmInput): Promise<{ id: string; name: string }> {
  const existing = await getFirm(id);
  if (!existing) throw new JournalError("That firm no longer exists.");
  const [row] = await db()
    .update(schema.tjPropFirms)
    .set({ name: input.name, website: input.website, logoId: input.logoId, description: input.description, notes: input.notes, active: input.active })
    .where(eq(schema.tjPropFirms.id, id))
    .returning({ id: schema.tjPropFirms.id, name: schema.tjPropFirms.name });
  return row;
}

export async function setFirmActive(id: string, active: boolean): Promise<{ id: string; name: string }> {
  const [row] = await db().update(schema.tjPropFirms).set({ active }).where(eq(schema.tjPropFirms.id, id)).returning({ id: schema.tjPropFirms.id, name: schema.tjPropFirms.name });
  if (!row) throw new JournalError("That firm no longer exists.");
  return row;
}

export async function deleteFirm(id: string): Promise<{ name: string }> {
  const firm = await getFirm(id);
  if (!firm) throw new JournalError("That firm no longer exists.");
  const [[{ n: accounts }], [{ n: txns }]] = await Promise.all([
    db().select({ n: count() }).from(schema.tjAccounts).where(eq(schema.tjAccounts.firmId, id)),
    db().select({ n: count() }).from(schema.tjTransactions).where(eq(schema.tjTransactions.firmId, id)),
  ]);
  if (Number(accounts) > 0 || Number(txns) > 0) {
    const parts = [];
    if (Number(accounts) > 0) parts.push(`${accounts} account${Number(accounts) === 1 ? "" : "s"}`);
    if (Number(txns) > 0) parts.push(`${txns} transaction${Number(txns) === 1 ? "" : "s"}`);
    throw new JournalError(`“${firm.name}” is still used by ${parts.join(" and ")}. Deactivate it instead of deleting it.`);
  }
  await db().delete(schema.tjPropFirms).where(eq(schema.tjPropFirms.id, id));
  return { name: firm.name };
}
