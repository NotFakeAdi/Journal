"use server";

import { z } from "zod";
import { requireOwner } from "../auth/dal";
import { invalidate, TAGS } from "../revalidate";
import {
  createUpload,
  deleteMedia,
  finalizeUpload,
  listMedia,
  MediaError,
  mediaUsage,
  updateMediaMeta,
  type MediaItem,
} from "./service";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

function failure(err: unknown): { ok: false; error: string } {
  if (err instanceof MediaError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Your session has expired. Sign in again." };
  console.error(err);
  return { ok: false, error: "Something went wrong. Please try again." };
}

const createSchema = z.object({
  filename: z.string().min(1).max(300),
  contentType: z.string().min(1).max(100),
  size: z.number().int().positive(),
});

export async function createUploadAction(input: z.input<typeof createSchema>) {
  try {
    const { user } = await requireOwner();
    const data = createSchema.parse(input);
    return { ok: true as const, data: await createUpload({ ...data, userId: user.id }) };
  } catch (err) {
    return failure(err);
  }
}

export async function finalizeUploadAction(mediaId: string): Promise<ActionResult<MediaItem>> {
  try {
    await requireOwner();
    const item = await finalizeUpload(z.uuid().parse(mediaId));
    invalidate([TAGS.media]);
    return { ok: true, data: item };
  } catch (err) {
    return failure(err);
  }
}

export async function listMediaAction(input: { query?: string; offset?: number; limit?: number }) {
  try {
    await requireOwner();
    const parsed = z
      .object({
        query: z.string().max(100).optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(input);
    return { ok: true as const, data: await listMedia(parsed) };
  } catch (err) {
    return failure(err);
  }
}

export async function updateMediaAction(
  id: string,
  data: { alt?: string; caption?: string; credit?: string },
): Promise<ActionResult<MediaItem>> {
  try {
    await requireOwner();
    const parsed = z
      .object({
        alt: z.string().max(500).optional(),
        caption: z.string().max(1000).optional(),
        credit: z.string().max(300).optional(),
      })
      .parse(data);
    const item = await updateMediaMeta(z.uuid().parse(id), parsed);
    invalidate([TAGS.media, TAGS.journal]);
    return { ok: true, data: item };
  } catch (err) {
    return failure(err);
  }
}

export async function mediaUsageAction(id: string) {
  try {
    await requireOwner();
    return { ok: true as const, data: await mediaUsage(z.uuid().parse(id)) };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteMediaAction(id: string): Promise<ActionResult<null>> {
  try {
    await requireOwner();
    await deleteMedia(z.uuid().parse(id));
    invalidate([TAGS.media, TAGS.journal]);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err);
  }
}
