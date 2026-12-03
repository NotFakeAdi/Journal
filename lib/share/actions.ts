"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { logActivity } from "../activity";
import { requireOwner } from "../auth/dal";
import { padDuration } from "../auth/next-path";
import { clientNetworkHash } from "../auth/session";
import { invalidate, TAGS } from "../revalidate";
import { mediaUrl } from "../media/url";
import { isValidPublicId, sharePath } from "./codes";
import { normalizePermissions } from "./permissions";
import { projectShare } from "./projections";
import { assertResource, createShare, getShareTarget, deleteShare, enterShare, revokeShare, sharesForResource, ShareError, updateSharePermissions, type CreateShareInput } from "./service";
import { leaveGuestShare, setGuestCookie } from "./session";
import type { CreatedShare, ShareListItem, ShareResourceType, ShareView } from "./types";

/**
 * Thin Server Action wrappers; the logic is in ./service.ts (tested without a
 * request). Owner actions call requireOwner() first. Codes are never logged.
 */

export type ShareActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

function failure(err: unknown): { ok: false; error: string } {
  if (err instanceof ShareError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Your session has ended. Enter your code again." };
  console.error("share action failed", err instanceof Error ? err.message : "unknown error");
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** Creates a share. The code in the result is shown once and never stored in clear text. */
export async function createShareAction(input: CreateShareInput): Promise<ShareActionResult<CreatedShare>> {
  try {
    await requireOwner();
    const created = await createShare(input);
    await logActivity({ userId: "owner", action: "share.changed", entityType: "share", entityId: created.id, summary: `Created share “${created.title}”` });
    invalidate([TAGS.shares]);
    refresh();
    return { ok: true, data: created };
  } catch (err) {
    return failure(err);
  }
}

export async function revokeShareAction(id: string): Promise<ShareActionResult<null>> {
  try {
    await requireOwner();
    const shareId = z.uuid().parse(id);
    await revokeShare(shareId);
    await logActivity({ userId: "owner", action: "share.changed", entityType: "share", entityId: shareId, summary: "Revoked a share" });
    invalidate([TAGS.shares]);
    refresh();
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteShareAction(id: string): Promise<ShareActionResult<null>> {
  try {
    await requireOwner();
    const shareId = z.uuid().parse(id);
    await deleteShare(shareId);
    await logActivity({ userId: "owner", action: "share.changed", entityType: "share", entityId: shareId, summary: "Deleted a share" });
    invalidate([TAGS.shares]);
    refresh();
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

/** Existing shares of one resource, for the ShareButton dialog. */
export async function listSharesForResourceAction(resourceType: ShareResourceType, resourceId?: string | null): Promise<ShareActionResult<ShareListItem[]>> {
  try {
    await requireOwner();
    const type = z.enum(["trade", "weekly_review", "monthly_review", "report"]).parse(resourceType);
    const id = resourceId ? z.uuid().parse(resourceId) : null;
    return { ok: true, data: await sharesForResource(type, id) };
  } catch (err) {
    return failure(err);
  }
}

const resourceTypeSchema = z.enum(["trade", "weekly_review", "monthly_review", "report"]);
const flagsSchema = z.record(z.string().max(40), z.boolean());

export type SharePreviewInput = {
  resourceType: ShareResourceType;
  resourceId?: string | null;
  report?: { scope: string; from: string; to: string } | null;
  title: string;
  permissions: Record<string, boolean>;
};

/**
 * The exact guest view for a share that is about to be created (or edited),
 * built by the same projection the guest page uses, with the chosen flags.
 * Owner only. Screenshots point at the owner's image route.
 */
export async function previewShareAction(input: SharePreviewInput): Promise<ShareActionResult<ShareView | null>> {
  try {
    await requireOwner();
    const resourceType = resourceTypeSchema.parse(input.resourceType);
    const { resourceId, params } = await assertResource(resourceType, input.resourceId ? z.uuid().parse(input.resourceId) : null, input.report);
    const flags = normalizePermissions(resourceType, flagsSchema.parse(input.permissions ?? {}));
    const title = z.string().trim().max(120).parse(input.title ?? "");
    return { ok: true, data: await projectShare({ resourceType, resourceId, params, title, mediaUrl }, flags) };
  } catch (err) {
    if (err instanceof z.ZodError) return { ok: false, error: "Choose what to share." };
    return failure(err);
  }
}

/** The guest view of an existing share with new flags (for editing), owner only. */
export async function previewExistingShareAction(id: string, permissions: Record<string, boolean>): Promise<ShareActionResult<ShareView | null>> {
  try {
    await requireOwner();
    const target = await getShareTarget(z.uuid().parse(id));
    if (!target) throw new ShareError("That share no longer exists.");
    const flags = normalizePermissions(target.resourceType, flagsSchema.parse(permissions ?? {}));
    return { ok: true, data: await projectShare({ ...target, mediaUrl }, flags) };
  } catch (err) {
    return failure(err);
  }
}

/** Replaces a share's permissions. Guests see the change on their next request. */
export async function updateSharePermissionsAction(id: string, permissions: Record<string, boolean>): Promise<ShareActionResult<null>> {
  try {
    await requireOwner();
    const shareId = z.uuid().parse(id);
    await updateSharePermissions(shareId, flagsSchema.parse(permissions ?? {}));
    await logActivity({ userId: "owner", action: "share.changed", entityType: "share", entityId: shareId, summary: "Changed what a share shows" });
    invalidate([TAGS.shares]);
    refresh();
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}

/* --------------------------------- Guests --------------------------------- */

export type GuestEntranceState = { error: string | null; at?: number };

const GUEST_ERRORS = {
  invalid: "That code did not open this share.",
  rate_limited: "Too many attempts. Wait a few minutes, then try again.",
  unavailable: "This link is not available.",
} as const;

/** Bound to a publicId by the guest entrance: `enterShareAction.bind(null, publicId)`. */
export async function enterShareAction(publicId: string, _prev: GuestEntranceState, formData: FormData): Promise<GuestEntranceState> {
  const startedAt = Date.now();
  if (!isValidPublicId(publicId)) {
    await padDuration(startedAt);
    return { error: GUEST_ERRORS.unavailable, at: Date.now() };
  }
  const code = formData.get("code");
  const result = await enterShare({ publicId, code: typeof code === "string" ? code : "", ipHash: await clientNetworkHash() });
  if (!result.ok) {
    await padDuration(startedAt);
    return { error: GUEST_ERRORS[result.reason], at: Date.now() };
  }
  await setGuestCookie(publicId, result.token, result.expiresAt);
  redirect(sharePath(publicId));
}

/** Ends the guest session for this share. */
export async function leaveShareAction(publicId: string): Promise<void> {
  if (!isValidPublicId(publicId)) return;
  await leaveGuestShare(publicId);
  redirect(sharePath(publicId));
}
