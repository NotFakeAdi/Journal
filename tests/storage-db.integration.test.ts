/**
 * STORAGE_DRIVER=db: image bytes round-trip through Postgres (media_objects)
 * byte-for-byte, overwrite in place, and delete. Skipped without a test DB.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

for (const file of [".env.local", ".env"]) {
  const full = path.resolve(process.cwd(), file);
  if (fs.existsSync(full)) process.loadEnvFile(full);
}
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  (process.env.DATABASE_URL?.includes("127.0.0.1:54339/journal") ? process.env.DATABASE_URL.replace(/\/journal$/, "/journal_test") : "");

describe.skipIf(!TEST_URL)("storage: db driver (Postgres)", () => {
  let storage: typeof import("@/lib/storage").storage;
  const key = `incoming/${randomUUID()}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.STORAGE_DRIVER = "db";
    process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: TEST_URL, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();
    ({ storage } = await import("@/lib/storage"));
  });

  afterAll(async () => {
    await storage().delete(key);
    await globalThis.__journalPool?.end();
  });

  it("selects the db driver and round-trips bytes exactly", async () => {
    expect(storage().driver).toBe("db");
    const bytes = randomBytes(300_000);
    expect(await storage().exists(key)).toBe(false);
    await storage().put(key, bytes, "image/png");
    expect(await storage().exists(key)).toBe(true);
    const back = await storage().get(key);
    expect(back && Buffer.compare(back, bytes)).toBe(0);
  });

  it("overwrites in place and deletes", async () => {
    const next = randomBytes(1024);
    await storage().put(key, next, "image/webp");
    expect(Buffer.compare((await storage().get(key))!, next)).toBe(0);
    await storage().delete(key);
    expect(await storage().get(key)).toBeNull();
    expect(await storage().exists(key)).toBe(false);
  });

  it("signs uploads through the owner-only /media/upload route", async () => {
    const target = await storage().createUploadTarget(key, "image/png", 10);
    expect(target.method).toBe("PUT");
    expect(target.url.startsWith("/media/upload?")).toBe(true);
  });
});
