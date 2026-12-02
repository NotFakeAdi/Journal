import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { eq } from "drizzle-orm";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { localDataDir } from "../env";
import { generateToken, hmac } from "../auth/crypto";
import { mediaIdFromStorageKey, mediaUrl } from "../media/url";

/**
 * Private object storage. Nothing in storage has a public URL: every image
 * is read on the server and streamed by app/media/[id]/route.ts (owner) or
 * app/s/[publicId]/media/[id]/route.ts (guest) after an authorisation check.
 *  - `s3`: a PRIVATE S3-compatible bucket (Cloudflare R2, S3, MinIO…). The
 *    browser uploads with a short-lived presigned PUT bound to one key,
 *    content type and size; reads are server-side GETs with the bucket keys.
 *    Do not attach a public domain or public bucket policy.
 *  - `local`: files on disk under LOCAL_DATA_DIR/uploads, written through
 *    app/media/upload/route.ts (owner session + HMAC-signed URL). Development
 *    only — serverless hosts have no persistent disk.
 */

export type UploadTarget = { method: "PUT"; url: string; headers: Record<string, string> };

export type StorageDriver = "local" | "s3" | "db";

export interface Storage {
  driver: StorageDriver;
  createUploadTarget(key: string, contentType: string, size: number): Promise<UploadTarget>;
  get(key: string): Promise<Buffer | null>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/* ------------------------------- local ----------------------------------- */

const uploadsDir = () => path.join(localDataDir(), "uploads");

function resolveLocal(key: string): string {
  if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(key) || key.includes("..")) throw new Error("Invalid storage key");
  const root = uploadsDir();
  const full = path.join(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return full;
}

/** Signs a local upload so only the server-issued target can be written. */
export function signLocalUpload(key: string, expires: number, contentType: string, size: number): string {
  return hmac(`upload:${key}:${expires}:${contentType}:${size}`);
}

const localStorage: Storage = {
  driver: "local",
  async createUploadTarget(key, contentType, size) {
    const expires = Date.now() + 10 * 60 * 1000;
    const sig = signLocalUpload(key, expires, contentType, size);
    const qs = new URLSearchParams({ key, expires: String(expires), sig, size: String(size), nonce: generateToken() });
    return { url: `/media/upload?${qs.toString()}`, method: "PUT", headers: { "Content-Type": contentType } };
  },
  async get(key) {
    try {
      return await fs.readFile(resolveLocal(key));
    } catch {
      return null;
    }
  },
  async put(key, body) {
    const full = resolveLocal(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  },
  async delete(key) {
    await fs.rm(resolveLocal(key), { force: true });
  },
  async exists(key) {
    try {
      await fs.access(resolveLocal(key));
      return true;
    } catch {
      return false;
    }
  },
};

/* --------------------------------- db ------------------------------------ */

/**
 * Bytes in Postgres (`media_objects`). For hosts without a disk where no object
 * store is wanted (Vercel). Uploads go through the same signed, owner-only
 * PUT /media/upload route as `local`, so they are capped by the host's request
 * body limit (Vercel: 4.5 MB) — MAX_UPLOAD_BYTES is set below that.
 */
const dbStorage: Storage = {
  driver: "db",
  createUploadTarget: (key, contentType, size) => localStorage.createUploadTarget(key, contentType, size),
  async get(key) {
    const { db, schema } = await import("@/db");
    const [row] = await db().select({ body: schema.mediaObjects.body }).from(schema.mediaObjects).where(eq(schema.mediaObjects.key, key)).limit(1);
    return row ? Buffer.from(row.body) : null;
  },
  async put(key, body, contentType) {
    const { db, schema } = await import("@/db");
    await db()
      .insert(schema.mediaObjects)
      .values({ key, body, contentType, sizeBytes: body.length })
      .onConflictDoUpdate({ target: schema.mediaObjects.key, set: { body, contentType, sizeBytes: body.length } });
  },
  async delete(key) {
    const { db, schema } = await import("@/db");
    await db().delete(schema.mediaObjects).where(eq(schema.mediaObjects.key, key));
  },
  async exists(key) {
    const { db, schema } = await import("@/db");
    const [row] = await db().select({ key: schema.mediaObjects.key }).from(schema.mediaObjects).where(eq(schema.mediaObjects.key, key)).limit(1);
    return !!row;
  },
};

/* --------------------------------- s3 ------------------------------------ */

let s3Client: S3Client | null = null;

function s3Config() {
  const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("STORAGE_DRIVER=s3 requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY (a private bucket).");
  }
  return {
    endpoint: S3_ENDPOINT,
    region: S3_REGION || "auto",
    bucket: S3_BUCKET,
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
  };
}

function client(): S3Client {
  if (s3Client) return s3Client;
  const c = s3Config();
  s3Client = new S3Client({
    region: c.region,
    endpoint: c.endpoint,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    // R2 does not support the newer default integrity checksums on presigned PUTs.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return s3Client;
}

const s3Storage: Storage = {
  driver: "s3",
  async createUploadTarget(key, contentType, size) {
    const c = s3Config();
    // Content-Type and Content-Length are part of the signature: the browser
    // cannot upload a different type or a larger file with this URL.
    const command = new PutObjectCommand({ Bucket: c.bucket, Key: key, ContentType: contentType, ContentLength: size });
    const url = await getSignedUrl(client(), command, {
      expiresIn: 600,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
    return { url, method: "PUT", headers: { "Content-Type": contentType } };
  },
  async get(key) {
    try {
      const res = await client().send(new GetObjectCommand({ Bucket: s3Config().bucket, Key: key }));
      if (!res.Body) return null;
      return Buffer.from(await res.Body.transformToByteArray());
    } catch {
      return null;
    }
  },
  async put(key, body, contentType) {
    await client().send(
      new PutObjectCommand({
        Bucket: s3Config().bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Objects are only ever read by the server; never cache them in shared caches.
        CacheControl: "private, no-store",
      }),
    );
  },
  async delete(key) {
    await client().send(new DeleteObjectCommand({ Bucket: s3Config().bucket, Key: key }));
  },
  async exists(key) {
    try {
      await client().send(new HeadObjectCommand({ Bucket: s3Config().bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  },
};

export function storage(): Storage {
  const configured = process.env.STORAGE_DRIVER;
  // On Vercel (no persistent disk) the default is the database driver.
  const driver: StorageDriver =
    configured === "s3" ? "s3" : configured === "db" || (!configured && process.env.VERCEL) ? "db" : "local";
  if (driver === "local" && process.env.VERCEL) {
    throw new Error("Local storage cannot be used on Vercel. Set STORAGE_DRIVER=db (images in Postgres) or s3.");
  }
  return driver === "s3" ? s3Storage : driver === "db" ? dbStorage : localStorage;
}

/**
 * @deprecated Media has no public URL any more. Use `mediaUrl(id)` from
 * `@/lib/media/url` (or `@/lib/media/service`). Kept for callers that still
 * hold a storage key: returns the owner-only `/media/<id>` URL for the media
 * id inside the key, or "" when the key holds none. Never a bucket URL.
 */
export function publicMediaUrl(storageKey: string): string {
  const id = mediaIdFromStorageKey(storageKey);
  return id ? mediaUrl(id) : "";
}
