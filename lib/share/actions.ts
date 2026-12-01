"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { logActivity } from "../activity";
import { requireOwner } from "../auth/dal";
import { padDuration } from "../auth/next-path";
import { clientNetworkHash } from "../auth/session";
import { invalidate, TAGS } from "../revalidate";
import { isValidPublicId, sharePath } from "./codes";
import { createShare, deleteShare, enterShare, revokeShare, sharesForResource, ShareError, type CreateShareInput } from "./service";
import { leaveGuestShare, setGuestCookie } from "./session";
import type { CreatedShare, ShareListItem, ShareResourceType } from "./types";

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
