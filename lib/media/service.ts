import "server-only";
import { desc, eq, ilike, inArray, lt, and, or, sql } from "drizzle-orm";
import sharp, { type Metadata as SharpMetadata } from "sharp";
import { db, schema } from "@/db";
import { storage } from "../storage";
import { mediaUrl } from "./url";

export { mediaUrl } from "./url";

/**
 * Media pipeline:
 *  1. `createUpload` validates the declared type/size, creates a `pending`
 *     row and returns a short-lived upload target for `incoming/<id>`.
 *  2. The browser PUTs the file directly to that target.
 *  3. `finalizeUpload` downloads the object, verifies the real bytes with
 *     sharp (rejecting anything that is not a supported raster image),
 *     auto-orients, caps dimensions, re-encodes (which strips EXIF/GPS),
 *     writes the final object, creates a blur placeholder and marks it ready.
 * SVG is intentionally not accepted (it can carry script).
 */

/** 4 MB: under Vercel's 4.5 MB request-body limit, since db/local uploads pass through a function. Chart screenshots are far smaller. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const ALLOWED_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
} as const;
export type AllowedMime = keyof typeof ALLOWED_MIME;
const MAX_DIMENSION = 3200;

export type MediaItem = {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
  credit: string;
  blurDataUrl: string | null;
  createdAt: string;
};

type MediaRow = typeof schema.media.$inferSelect;

export function toMediaItem(row: MediaRow): MediaItem {
  return {
    id: row.id,
    // Owner URL; authorised per request by app/media/[id]/route.ts.
    url: mediaUrl(row.id),
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    alt: row.alt,
    caption: row.caption,
    credit: row.credit,
    blurDataUrl: row.blurDataUrl,
    createdAt: row.createdAt.toISOString(),
  };
}

export class MediaError extends Error {}

function cleanFilename(name: string): string {
  return (
    name
      .replace(/[/\\?%*:|"<>\u0000-\u001f]/g, "")
      .trim()
      .slice(0, 160) || "image"
  );
}

export async function createUpload(input: { filename: string; contentType: string; size: number; userId: string }) {
  const contentType = input.contentType.toLowerCase();
  if (!Object.hasOwn(ALLOWED_MIME, contentType)) throw new MediaError("Unsupported file type. Use JPEG, PNG, WebP, AVIF or GIF.");
  if (!Number.isInteger(input.size) || input.size <= 0) throw new MediaError("The file is empty.");
  if (input.size > MAX_UPLOAD_BYTES) throw new MediaError("Images must be 4 MB or smaller.");

  const [row] = await db()
    .insert(schema.media)
    .values({
      storageKey: `pending/${crypto.randomUUID()}`,
      filename: cleanFilename(input.filename),
      mimeType: contentType,
      sizeBytes: input.size,
      status: "pending",
    })
    .returning();

  const incomingKey = `incoming/${row.id}`;
  await db().update(schema.media).set({ storageKey: incomingKey }).where(eq(schema.media.id, row.id));
  const target = await storage().createUploadTarget(incomingKey, contentType, input.size);
  return { mediaId: row.id, target };
}

export async function finalizeUpload(mediaId: string): Promise<MediaItem> {
  const row = await db().query.media.findFirst({ where: eq(schema.media.id, mediaId) });
  if (!row) throw new MediaError("Upload not found.");
  if (row.status === "ready") return toMediaItem(row);

  const store = storage();
  const incomingKey = row.storageKey;
  const original = await store.get(incomingKey);
  if (!original) throw new MediaError("The upload did not reach storage. Please try again.");

  const fail = async (message: string): Promise<never> => {
    await store.delete(incomingKey).catch(() => {});
    await db().delete(schema.media).where(eq(schema.media.id, mediaId));
    throw new MediaError(message);
  };

  if (original.length > MAX_UPLOAD_BYTES) return fail("Images must be 4 MB or smaller.");

  let meta: SharpMetadata;
  try {
    meta = await sharp(original, { limitInputPixels: 120_000_000 }).metadata();
  } catch {
    return fail("That file is not a valid image.");
  }

  const formatToMime: Record<string, AllowedMime> = {
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    heif: "image/avif",
    avif: "image/avif",
    gif: "image/gif",
  };
  const actualMime = meta.format ? formatToMime[meta.format] : undefined;
  if (!actualMime) return fail("Unsupported image format. Use JPEG, PNG, WebP, AVIF or GIF.");

  const animated = (meta.pages ?? 1) > 1;
  let output: Buffer;
  let width: number | null = null;
  let height: number | null = null;

  try {
    if (actualMime === "image/gif" || animated) {
      // Keep animation; re-encoding still drops metadata.
      const pipeline = sharp(original, { animated: true, limitInputPixels: 120_000_000 });
      const res = await (actualMime === "image/gif" ? pipeline.gif() : pipeline.webp({ quality: 85 })).toBuffer({
        resolveWithObject: true,
      });
      output = res.data;
      width = res.info.width;
      height = res.info.pageHeight ?? res.info.height;
    } else {
      let pipeline = sharp(original, { limitInputPixels: 120_000_000 })
        .rotate()
        .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true });
      pipeline =
        actualMime === "image/jpeg"
          ? pipeline.jpeg({ quality: 86, mozjpeg: true })
          : actualMime === "image/png"
            ? pipeline.png({ compressionLevel: 9 })
            : actualMime === "image/webp"
              ? pipeline.webp({ quality: 86 })
              : pipeline.avif({ quality: 60 });
      const res = await pipeline.toBuffer({ resolveWithObject: true });
      output = res.data;
      width = res.info.width;
      height = res.info.height;
    }
  } catch {
    return fail("The image could not be processed.");
  }

  let blurDataUrl: string | null = null;
  try {
    const tiny = await sharp(output, { animated: false }).resize(16, 16, { fit: "inside" }).webp({ quality: 40 }).toBuffer();
    blurDataUrl = `data:image/webp;base64,${tiny.toString("base64")}`;
  } catch {
    blurDataUrl = null;
  }

  const outMime: AllowedMime = animated && actualMime !== "image/gif" ? "image/webp" : actualMime;
  const now = new Date();
  const finalKey = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${mediaId}.${ALLOWED_MIME[outMime]}`;
  await store.put(finalKey, output, outMime);
  await store.delete(incomingKey).catch(() => {});

  const [updated] = await db()
    .update(schema.media)
    .set({
      storageKey: finalKey,
      mimeType: outMime,
      sizeBytes: output.length,
      width,
      height,
      blurDataUrl,
      status: "ready",
    })
    .where(eq(schema.media.id, mediaId))
    .returning();
  return toMediaItem(updated);
}

export async function listMedia(opts: { query?: string; limit?: number; offset?: number } = {}) {
  const limit = Math.min(opts.limit ?? 40, 100);
  const q = opts.query?.trim();
  const where = and(
    eq(schema.media.status, "ready"),
    q
      ? or(
          ilike(schema.media.filename, `%${q}%`),
          ilike(schema.media.alt, `%${q}%`),
          ilike(schema.media.caption, `%${q}%`),
        )
      : undefined,
  );
  const [rows, [{ total }]] = await Promise.all([
    db()
      .select()
      .from(schema.media)
      .where(where)
      .orderBy(desc(schema.media.createdAt))
      .limit(limit)
      .offset(opts.offset ?? 0),
    db().select({ total: sql<number>`count(*)::int` }).from(schema.media).where(where),
  ]);
  return { items: rows.map(toMediaItem), total };
}

export async function getMediaByIds(ids: string[]): Promise<Map<string, MediaItem>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map();
  const rows = await db().select().from(schema.media).where(inArray(schema.media.id, unique));
  return new Map(rows.map((r) => [r.id, toMediaItem(r)]));
}

export async function updateMediaMeta(id: string, data: { alt?: string; caption?: string; credit?: string }) {
  const [row] = await db()
    .update(schema.media)
    .set({
      ...(data.alt !== undefined ? { alt: data.alt.slice(0, 500) } : {}),
      ...(data.caption !== undefined ? { caption: data.caption.slice(0, 1000) } : {}),
      ...(data.credit !== undefined ? { credit: data.credit.slice(0, 300) } : {}),
    })
    .where(eq(schema.media.id, id))
    .returning();
  if (!row) throw new MediaError("Image not found.");
  return toMediaItem(row);
}

export type MediaUsage = { id: string; title: string; href: string };

/** Where this media item is used: trade screenshots (journal images and receipts reference media by id in JSON/columns). */
export async function mediaUsage(id: string): Promise<MediaUsage[]> {
  const tradeMedia = await db()
    .select({ id: schema.tjTrades.id, slug: schema.tjTrades.slug, assetClass: schema.tjTrades.assetClass, deletedAt: schema.tjTrades.deletedAt })
    .from(schema.tjTradeMedia)
    .innerJoin(schema.tjTrades, eq(schema.tjTrades.id, schema.tjTradeMedia.tradeId))
    .where(eq(schema.tjTradeMedia.mediaId, id))
    .limit(20);
  // A trade in Recently deleted still uses the image (it can be restored), so it counts, labelled as such.
  return tradeMedia.map((t) =>
    t.deletedAt
      ? { id: t.id, title: `Trade ${t.slug} (in Recently deleted)`, href: "/trades/deleted" }
      : { id: t.id, title: `Trade ${t.slug}`, href: `/${t.assetClass}/trades/${t.id}` },
  );
}

export async function deleteMedia(id: string) {
  const row = await db().query.media.findFirst({ where: eq(schema.media.id, id) });
  if (!row) return;
  await storage()
    .delete(row.storageKey)
    .catch(() => {});
  await db().delete(schema.media).where(eq(schema.media.id, id));
}

/** Removes abandoned uploads older than a day. */
export async function purgeStaleUploads() {
  const stale = await db()
    .select()
    .from(schema.media)
    .where(and(eq(schema.media.status, "pending"), lt(schema.media.createdAt, new Date(Date.now() - 86_400_000))));
  for (const row of stale) {
    await storage()
      .delete(row.storageKey)
      .catch(() => {});
    await db().delete(schema.media).where(eq(schema.media.id, row.id));
  }
  return stale.length;
}
