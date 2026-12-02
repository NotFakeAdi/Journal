import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/session";
import { MAX_UPLOAD_BYTES } from "@/lib/media/service";
import { signLocalUpload, storage } from "@/lib/storage";

/**
 * Upload target for STORAGE_DRIVER=local (development) and db (bytes in Postgres). Mirrors the S3
 * presigned-PUT contract: the URL is signed by the server (HMAC with
 * AUTH_SECRET), bound to one `incoming/` key, content type and size, and
 * expires after 10 minutes. The request must also carry a valid owner
 * session. Bytes land in LOCAL_DATA_DIR/uploads or media_objects; neither has a public route.
 */
export async function PUT(request: NextRequest) {
  const deny = (status: number, error: string) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
  if (storage().driver === "s3") return deny(404, "Not available");
  if (!(await getCurrentSession())) return deny(401, "Unauthorised");

  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return deny(403, "Bad origin");

  const params = request.nextUrl.searchParams;
  const key = params.get("key") ?? "";
  const expires = Number(params.get("expires"));
  const size = Number(params.get("size"));
  const sig = params.get("sig") ?? "";
  const contentType = request.headers.get("content-type") ?? "";

  if (!/^incoming\/[0-9a-f-]{36}$/.test(key) || !Number.isFinite(expires) || Date.now() > expires) return deny(403, "Upload link expired");
  const expected = Buffer.from(signLocalUpload(key, expires, contentType, size));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return deny(403, "Invalid signature");

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) return deny(413, "Too large");
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length !== size || body.length > MAX_UPLOAD_BYTES) return deny(400, "Size mismatch");
  await storage().put(key, body, contentType);
  return new NextResponse(null, { status: 200 });
}
