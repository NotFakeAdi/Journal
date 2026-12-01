import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { storage } from "../storage";
import { isMediaId } from "./url";

/**
 * Streams one processed image after the caller has authorised the request.
 * Shared by the owner route (/media/<id>) and the guest route
 * (/s/<publicId>/media/<id>).
 */

const SAFE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

export function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** A ready media row by id (owner access), or null. */
export async function readyMedia(id: string): Promise<{ storageKey: string; mimeType: string } | null> {
  if (!isMediaId(id)) return null;
  const [row] = await db()
    .select({ storageKey: schema.media.storageKey, mimeType: schema.media.mimeType })
    .from(schema.media)
    .where(and(eq(schema.media.id, id), eq(schema.media.status, "ready")))
    .limit(1);
  return row ?? null;
}

export async function mediaResponse(row: { storageKey: string; mimeType: string }, cacheControl: string): Promise<Response> {
  if (!SAFE_TYPES.has(row.mimeType)) return notFound();
  const body = await storage().get(row.storageKey);
  if (!body) return notFound();
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": row.mimeType,
      "Content-Length": String(body.length),
      "Cache-Control": cacheControl,
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
