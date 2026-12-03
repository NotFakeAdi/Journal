import "server-only";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { generateToken, sha256Hex } from "../auth/crypto";
import { getDummyHash, hashAccessCode, validateAccessCode, verifyAccessCode } from "../auth/password";
import { beginPasswordAttempt, completeSignIn } from "../auth/rate-limit";
import {
  generatePublicId,
  generateShareCode,
  guestSessionExpiry,
  isValidPublicId,
  resolveExpiry,
  sharePath,
  shareStatus,
  type ExpiryChoice,
} from "./codes";
import { allowedMediaKinds, effectivePermissions, grantsAnyNotes, normalizePermissions, permissionSummary, presetPermissions, DEFAULT_SHARE_PRESET, type PermissionFlags } from "./permissions";
import { REPORT_SCOPE_LABELS, type CreatedShare, type ReportScope, type ShareListItem, type ShareResourceOptions, type ShareResourceType } from "./types";

/**
 * Guest shares: one read-only resource behind an unguessable URL and a
 * separate access code. Only the code's scrypt hash is stored.
 *
 * All functions take plain values (no cookies/headers) so the whole flow is
 * testable; ./session.ts and ./actions.ts do the request plumbing.
 */

export class ShareError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const reportParamsSchema = z
  .object({
    scope: z.enum(["forex", "crypto", "combined"]),
    from: z.string().regex(DATE),
    to: z.string().regex(DATE),
  })
  .refine((p) => p.from <= p.to, { message: "The start date must be on or before the end date." });
export type ReportParams = z.infer<typeof reportParamsSchema>;

export const createShareSchema = z.object({
  resourceType: z.enum(["trade", "weekly_review", "monthly_review", "report"]),
  resourceId: z.uuid().nullish(),
  report: z.object({ scope: z.string(), from: z.string(), to: z.string() }).nullish(),
  title: z.string().trim().min(1, "Give the share a title.").max(120),
  /** Owner-typed code; ignored when generateCode is set. */
  code: z.string().max(256).nullish(),
  generateCode: z.boolean().default(false),
  expiry: z.enum(["none", "1", "7", "30", "custom"]).default("7"),
  expiresOn: z.string().nullish(),
  /**
   * Granular flags (lib/share/permissions.ts). When absent: the legacy
   * includeNotes/includeMedia pair if either is given, otherwise the
   * private-leaning default preset ("Performance only").
   */
  permissions: z.record(z.string(), z.boolean()).nullish(),
  /** Legacy switches (trade shares before permissions existed). */
  includeNotes: z.boolean().optional(),
  includeMedia: z.boolean().optional(),
});
export type CreateShareInput = z.input<typeof createShareSchema>;

/** The share row minus its code hash: what the guest side works with. */
export type ShareRecord = {
  id: string;
  publicId: string;
  resourceType: ShareResourceType;
  resourceId: string | null;
  params: Record<string, unknown>;
  title: string;
  includeNotes: boolean;
  includeMedia: boolean;
  /** As stored: `{}` for shares from before permissions existed (see projections.shareFlags). */
  permissions: Record<string, boolean>;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

const recordColumns = {
  id: schema.shares.id,
  publicId: schema.shares.publicId,
  resourceType: schema.shares.resourceType,
  resourceId: schema.shares.resourceId,
  params: schema.shares.params,
  title: schema.shares.title,
  includeNotes: schema.shares.includeNotes,
  includeMedia: schema.shares.includeMedia,
  permissions: schema.shares.permissions,
  expiresAt: schema.shares.expiresAt,
  revokedAt: schema.shares.revokedAt,
};

/**
 * The flags a new share stores: always one explicit boolean per category, so
 * the row never falls back to the legacy derivation.
 */
export function resolveNewPermissions(
  resourceType: ShareResourceType,
  input: { permissions?: Record<string, boolean> | null; includeNotes?: boolean; includeMedia?: boolean },
): PermissionFlags {
  if (input.permissions) return normalizePermissions(resourceType, input.permissions);
  if (input.includeNotes !== undefined || input.includeMedia !== undefined) {
    return effectivePermissions(resourceType, {}, { includeNotes: input.includeNotes ?? true, includeMedia: input.includeMedia ?? true });
  }
  return presetPermissions(resourceType, DEFAULT_SHARE_PRESET);
}

/** Legacy columns kept consistent with the flags (older readers see the nearest equivalent). */
function legacyColumns(resourceType: ShareResourceType, flags: PermissionFlags): { includeNotes: boolean; includeMedia: boolean } {
  if (resourceType !== "trade") return { includeNotes: true, includeMedia: false };
  return { includeNotes: grantsAnyNotes(flags), includeMedia: allowedMediaKinds(flags).length > 0 };
}

/** Checks the resource exists (owner side) and returns what a share of it stores. */
export async function assertResource(resourceType: ShareResourceType, resourceId: string | null | undefined, report: unknown): Promise<{ resourceId: string | null; params: Record<string, unknown> }> {
  if (resourceType === "report") {
    const parsed = reportParamsSchema.safeParse(report);
    if (!parsed.success) throw new ShareError(parsed.error.issues.find((i) => i.code === "custom")?.message ?? "Choose a scope and a date range.");
    return { resourceId: null, params: { scope: parsed.data.scope, from: parsed.data.from, to: parsed.data.to } };
  }
  if (!resourceId) throw new ShareError("Choose what to share.");
  if (resourceType === "trade") {
    const [row] = await db()
      .select({ id: schema.tjTrades.id })
      .from(schema.tjTrades)
      .where(and(eq(schema.tjTrades.id, resourceId), isNull(schema.tjTrades.deletedAt)))
      .limit(1);
    if (!row) throw new ShareError("That trade no longer exists.");
  } else {
    const kind = resourceType === "weekly_review" ? "weekly" : "monthly";
    const [row] = await db()
      .select({ id: schema.tjReviews.id })
      .from(schema.tjReviews)
      .where(and(eq(schema.tjReviews.id, resourceId), eq(schema.tjReviews.kind, kind)))
      .limit(1);
    if (!row) throw new ShareError("That review no longer exists.");
  }
  return { resourceId, params: {} };
}

/** Creates a share. The returned code is the only copy that will ever exist in clear text. */
export async function createShare(input: CreateShareInput, now = new Date()): Promise<CreatedShare> {
  const parsed = createShareSchema.safeParse(input);
  if (!parsed.success) throw new ShareError(parsed.error.issues[0]?.message ?? "Check the share details.");
  const data = parsed.data;

  const { resourceId, params } = await assertResource(data.resourceType, data.resourceId, data.report);

  const code = data.generateCode ? generateShareCode() : (data.code ?? "").trim();
  if (!data.generateCode) {
    const weak = validateAccessCode(code);
    if (weak) throw new ShareError(`Access code: ${weak}`);
  }

  const expiry = resolveExpiry(data.expiry as ExpiryChoice, data.expiresOn, now);
  if ("error" in expiry) throw new ShareError(expiry.error);

  const permissions = resolveNewPermissions(data.resourceType, data);
  const publicId = generatePublicId();
  const [row] = await db()
    .insert(schema.shares)
    .values({
      publicId,
      resourceType: data.resourceType,
      resourceId,
      params,
      title: data.title,
      codeHash: await hashAccessCode(code),
      ...legacyColumns(data.resourceType, permissions),
      permissions,
      expiresAt: expiry.expiresAt,
    })
    .returning({ id: schema.shares.id, title: schema.shares.title });

  return { id: row.id, publicId, path: sharePath(publicId), code, title: row.title };
}

/** Labels for the owner's list ("EURUSD long · 21 Nov 2026", "Weekly review · …"). */
async function resourceLabels(rows: { resourceType: ShareResourceType; resourceId: string | null; params: Record<string, unknown> }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const tradeIds = rows.filter((r) => r.resourceType === "trade" && r.resourceId).map((r) => r.resourceId as string);
  const reviewIds = rows.filter((r) => (r.resourceType === "weekly_review" || r.resourceType === "monthly_review") && r.resourceId).map((r) => r.resourceId as string);
  if (tradeIds.length) {
    const trades = await db()
      .select({ id: schema.tjTrades.id, tradeDate: schema.tjTrades.tradeDate, direction: schema.tjTrades.direction, symbol: schema.tjInstruments.symbol })
      .from(schema.tjTrades)
      .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, schema.tjTrades.instrumentId))
      .where(and(inArray(schema.tjTrades.id, tradeIds), isNull(schema.tjTrades.deletedAt)));
    for (const t of trades) out.set(t.id, `${t.symbol} ${t.direction} · ${t.tradeDate}`);
  }
  if (reviewIds.length) {
    const reviews = await db()
      .select({ id: schema.tjReviews.id, kind: schema.tjReviews.kind, scope: schema.tjReviews.scope, periodStart: schema.tjReviews.periodStart, periodEnd: schema.tjReviews.periodEnd })
      .from(schema.tjReviews)
      .where(inArray(schema.tjReviews.id, reviewIds));
    for (const r of reviews) out.set(r.id, reviewLabel(r));
  }
  return out;
}

export function reviewLabel(r: { kind: string; scope: string; periodStart: string; periodEnd: string }): string {
  const scope = REPORT_SCOPE_LABELS[r.scope as ReportScope] ?? r.scope;
  return `${r.kind === "monthly" ? "Monthly" : "Weekly"} · ${scope} · ${r.periodStart} to ${r.periodEnd}`;
}

export function reportLabel(params: Record<string, unknown>): string {
  const p = reportParamsSchema.safeParse(params);
  if (!p.success) return "Report";
  return `${REPORT_SCOPE_LABELS[p.data.scope]} · ${p.data.from} to ${p.data.to}`;
}

export async function listShares(now = new Date()): Promise<ShareListItem[]> {
  const rows = await db()
    .select({
      ...recordColumns,
      createdAt: schema.shares.createdAt,
      lastAccessedAt: schema.shares.lastAccessedAt,
      accessCount: schema.shares.accessCount,
    })
    .from(schema.shares)
    .orderBy(desc(schema.shares.createdAt));
  const labels = await resourceLabels(rows);
  return rows.map((r) => {
    const permissions = effectivePermissions(r.resourceType, r.permissions, { includeNotes: r.includeNotes, includeMedia: r.includeMedia });
    return {
    id: r.id,
    publicId: r.publicId,
    path: sharePath(r.publicId),
    resourceType: r.resourceType,
    resourceLabel:
      r.resourceType === "report" ? reportLabel(r.params) : r.resourceId ? (labels.get(r.resourceId) ?? "No longer exists") : "No longer exists",
    title: r.title,
    includeNotes: r.includeNotes,
    includeMedia: r.includeMedia,
    permissions,
    permissionSummary: permissionSummary(r.resourceType, permissions),
    status: shareStatus(r, now),
    expiresAt: r.expiresAt?.toISOString() ?? null,
    revokedAt: r.revokedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    lastAccessedAt: r.lastAccessedAt?.toISOString() ?? null,
    accessCount: r.accessCount,
    };
  });
}

/**
 * Replaces a share's flags (owner). Takes effect on the guest's next request:
 * every guest page and image re-reads the share.
 */
export async function updateSharePermissions(id: string, permissions: Record<string, boolean>): Promise<boolean> {
  const [row] = await db().select({ resourceType: schema.shares.resourceType }).from(schema.shares).where(eq(schema.shares.id, id)).limit(1);
  if (!row) throw new ShareError("That share no longer exists.");
  const flags = normalizePermissions(row.resourceType, permissions);
  const updated = await db()
    .update(schema.shares)
    .set({ permissions: flags, ...legacyColumns(row.resourceType, flags) })
    .where(eq(schema.shares.id, id))
    .returning({ id: schema.shares.id });
  return updated.length > 0;
}

/** Revokes a share and ends every guest session it has. */
export async function revokeShare(id: string): Promise<boolean> {
  const [row] = await db()
    .update(schema.shares)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.shares.id, id), sql`${schema.shares.revokedAt} is null`))
    .returning({ id: schema.shares.id });
  await db().delete(schema.shareSessions).where(eq(schema.shareSessions.shareId, id));
  return !!row;
}

export async function deleteShare(id: string): Promise<boolean> {
  const rows = await db().delete(schema.shares).where(eq(schema.shares.id, id)).returning({ id: schema.shares.id });
  return rows.length > 0;
}

/** Shares of one resource (for the ShareButton dialog). Reports have no id, so every report share is returned. */
export async function sharesForResource(resourceType: ShareResourceType, resourceId: string | null, now = new Date()): Promise<ShareListItem[]> {
  const ids = await db()
    .select({ id: schema.shares.id })
    .from(schema.shares)
    .where(resourceId ? and(eq(schema.shares.resourceType, resourceType), eq(schema.shares.resourceId, resourceId)) : eq(schema.shares.resourceType, resourceType));
  const wanted = new Set(ids.map((r) => r.id));
  return (await listShares(now)).filter((s) => wanted.has(s.id));
}

/* --------------------------------- Guests --------------------------------- */

async function findShareByPublicId(publicId: string): Promise<(ShareRecord & { codeHash: string }) | null> {
  if (!isValidPublicId(publicId)) return null;
  const [row] = await db()
    .select({ ...recordColumns, codeHash: schema.shares.codeHash })
    .from(schema.shares)
    .where(eq(schema.shares.publicId, publicId))
    .limit(1);
  return row ?? null;
}

/** The entrance needs only the title, and only for an active share. */
export async function shareEntrance(publicId: string, now = new Date()): Promise<{ title: string } | null> {
  const share = await findShareByPublicId(publicId);
  if (!share || shareStatus(share, now) !== "active") return null;
  return { title: share.title };
}

export type EnterShareResult =
  | { ok: true; token: string; expiresAt: Date; shareId: string }
  | { ok: false; reason: "invalid" | "rate_limited" | "unavailable" };

/**
 * Checks a guest's code (rate limited with identifier `share:<publicId>`)
 * and opens a guest session bound to that one share.
 */
export async function enterShare(input: { publicId: string; code: string; ipHash: string }, now = new Date()): Promise<EnterShareResult> {
  const code = typeof input.code === "string" ? input.code : "";
  if (!isValidPublicId(input.publicId)) {
    await verifyAccessCode(code, await getDummyHash());
    return { ok: false, reason: "unavailable" };
  }
  const identifier = `share:${input.publicId}`;
  const gate = await beginPasswordAttempt({ identifier, ipHash: input.ipHash, trustedDevice: false });
  if (!gate.allowed) return { ok: false, reason: "rate_limited" };

  const share = await findShareByPublicId(input.publicId);
  const active = !!share && shareStatus(share, now) === "active";
  const matches = await verifyAccessCode(code, active ? share.codeHash : await getDummyHash());
  if (!active) return { ok: false, reason: "unavailable" };
  if (!matches || !code) return { ok: false, reason: "invalid" };

  await completeSignIn(gate.attemptId, identifier);
  const token = generateToken();
  const expiresAt = guestSessionExpiry(share.expiresAt, now);
  await db().insert(schema.shareSessions).values({ id: sha256Hex(token), shareId: share.id, expiresAt });
  await db()
    .update(schema.shares)
    .set({ accessCount: sql`${schema.shares.accessCount} + 1`, lastAccessedAt: now })
    .where(eq(schema.shares.id, share.id));
  if (Math.random() < 0.05) await purgeExpiredShareSessions();
  return { ok: true, token, expiresAt, shareId: share.id };
}

const LAST_ACCESS_THROTTLE_MS = 60_000;

/**
 * Re-checked on every guest request: the token's session exists, belongs to
 * the share at this publicId, has not expired, and the share is neither
 * revoked nor expired. Anything else → null.
 */
export async function resolveGuestShare(publicId: string, token: string | null | undefined, now = new Date()): Promise<ShareRecord | null> {
  if (!isValidPublicId(publicId) || !token || token.length > 100) return null;
  const [row] = await db()
    .select({ ...recordColumns, sessionExpiresAt: schema.shareSessions.expiresAt, lastAccessedAt: schema.shares.lastAccessedAt })
    .from(schema.shareSessions)
    .innerJoin(schema.shares, eq(schema.shares.id, schema.shareSessions.shareId))
    .where(and(eq(schema.shareSessions.id, sha256Hex(token)), eq(schema.shares.publicId, publicId)))
    .limit(1);
  if (!row) return null;
  if (row.sessionExpiresAt.getTime() <= now.getTime()) return null;
  if (shareStatus(row, now) !== "active") return null;
  if (!row.lastAccessedAt || now.getTime() - row.lastAccessedAt.getTime() > LAST_ACCESS_THROTTLE_MS) {
    await db().update(schema.shares).set({ lastAccessedAt: now }).where(eq(schema.shares.id, row.id));
  }
  const { sessionExpiresAt: _s, lastAccessedAt: _l, ...share } = row;
  return share;
}

/** Ends one guest session (the guest's "leave" button). */
export async function endGuestSession(token: string): Promise<void> {
  if (!token || token.length > 100) return;
  await db().delete(schema.shareSessions).where(eq(schema.shareSessions.id, sha256Hex(token)));
}

export async function purgeExpiredShareSessions(): Promise<void> {
  await db().delete(schema.shareSessions).where(lt(schema.shareSessions.expiresAt, new Date()));
}

/* ------------------------------ Owner pickers ----------------------------- */

/** Recent trades and all reviews, for the create-share form. */
export async function shareResourceOptions(limit = 60): Promise<ShareResourceOptions> {
  const [trades, reviews] = await Promise.all([
    db()
      .select({
        id: schema.tjTrades.id,
        tradeDate: schema.tjTrades.tradeDate,
        direction: schema.tjTrades.direction,
        assetClass: schema.tjTrades.assetClass,
        symbol: schema.tjInstruments.symbol,
        netPnl: schema.tjTrades.netPnl,
        currency: schema.tjTrades.currency,
        realizedR: schema.tjTrades.realizedR,
      })
      .from(schema.tjTrades)
      .innerJoin(schema.tjInstruments, eq(schema.tjInstruments.id, schema.tjTrades.instrumentId))
      .where(isNull(schema.tjTrades.deletedAt))
      .orderBy(desc(schema.tjTrades.tradeDate), desc(schema.tjTrades.openedAt))
      .limit(limit),
    db()
      .select({ id: schema.tjReviews.id, kind: schema.tjReviews.kind, scope: schema.tjReviews.scope, periodStart: schema.tjReviews.periodStart, periodEnd: schema.tjReviews.periodEnd })
      .from(schema.tjReviews)
      .orderBy(desc(schema.tjReviews.periodStart))
      .limit(200),
  ]);
  return {
    trades: trades.map((t) => ({
      id: t.id,
      tradeDate: t.tradeDate,
      assetClass: t.assetClass,
      label: `${t.tradeDate} · ${t.symbol} ${t.direction}${t.realizedR !== null ? ` · ${t.realizedR > 0 ? "+" : ""}${t.realizedR.toFixed(2)}R` : t.netPnl !== null ? ` · ${t.netPnl > 0 ? "+" : ""}${t.netPnl.toFixed(2)} ${t.currency}` : ""}`,
    })),
    reviews: reviews
      .filter((r): r is typeof r & { kind: "weekly" | "monthly" } => r.kind === "weekly" || r.kind === "monthly")
      .map((r) => ({ id: r.id, kind: r.kind, label: reviewLabel(r) })),
  };
}

/** What an existing share points at (owner side: preview while editing its permissions). */
export async function getShareTarget(id: string): Promise<{ resourceType: ShareResourceType; resourceId: string | null; params: Record<string, unknown>; title: string } | null> {
  const [row] = await db()
    .select({ resourceType: schema.shares.resourceType, resourceId: schema.shares.resourceId, params: schema.shares.params, title: schema.shares.title })
    .from(schema.shares)
    .where(eq(schema.shares.id, id))
    .limit(1);
  return row ?? null;
}
