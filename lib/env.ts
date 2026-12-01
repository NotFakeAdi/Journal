import "server-only";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

/**
 * Server-side environment, validated lazily so a missing optional variable
 * (e.g. storage credentials during a CI build) only fails the code path that
 * needs it, with a clear message.
 */

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
  /** local (development disk) or s3 (a private S3-compatible bucket). Media is never served from storage directly. */
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  LOCAL_DATA_DIR: z.string().optional(),
  /** scrypt hash of the owner access code (npm run access:set). When unset, the hash stored in the database is used. */
  OWNER_ACCESS_CODE_HASH: z
    .string()
    .optional()
    .refine(
      (v) => !v || /^scrypt[.$]\d{1,2}[.$]\d{1,2}[.$]\d{1,2}[.$][A-Za-z0-9+/=]+[.$][A-Za-z0-9+/=]+$/.test(v.trim()),
      "OWNER_ACCESS_CODE_HASH must be the value printed by npm run access:set",
    ),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}\nSee .env.example.`);
  }
  cached = parsed.data;
  return cached;
}

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function localDataDir(): string {
  return process.env.LOCAL_DATA_DIR || path.join(os.homedir(), ".journal-data");
}

export const isProduction = process.env.NODE_ENV === "production";
