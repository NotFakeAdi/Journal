/** Media URLs are owner-only routes; nothing points at storage. Unauthenticated requests get 404. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({ getCurrentSession: vi.fn().mockResolvedValue(null) }));

describe("media urls", () => {
  it("mediaUrl and the deprecated publicMediaUrl alias both give /media/<id>", async () => {
    const { mediaUrl, mediaIdFromStorageKey, isMediaId } = await import("@/lib/media/url");
    const { publicMediaUrl } = await import("@/lib/storage");
    const id = "0b7c7e2e-1a2b-4c3d-8e9f-0123456789ab";
    expect(mediaUrl(id)).toBe(`/media/${id}`);
    expect(mediaIdFromStorageKey(`media/2026/11/${id}.jpg`)).toBe(id);
    expect(mediaIdFromStorageKey(`incoming/${id}`)).toBe(id);
    expect(mediaIdFromStorageKey("media/2026/11/not-an-id.jpg")).toBeNull();
    expect(publicMediaUrl(`media/2026/11/${id}.webp`)).toBe(`/media/${id}`);
    expect(publicMediaUrl("pending/whatever")).toBe("");
    expect(isMediaId(id)).toBe(true);
    expect(isMediaId(`${id}/../x`)).toBe(false);
  });

  it("toMediaItem never exposes a storage URL", async () => {
    const { toMediaItem } = await import("@/lib/media/service");
    const now = new Date();
    const item = toMediaItem({
      id: "0b7c7e2e-1a2b-4c3d-8e9f-0123456789ab",
      storageKey: "media/2026/11/0b7c7e2e-1a2b-4c3d-8e9f-0123456789ab.jpg",
      filename: "a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1,
      width: 1,
      height: 1,
      alt: "",
      caption: "",
      credit: "",
      blurDataUrl: null,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    });
    expect(item.url).toBe("/media/0b7c7e2e-1a2b-4c3d-8e9f-0123456789ab");
    expect(JSON.stringify(item)).not.toContain("storage");
  });

  it("the owner media route returns 404 without an owner session", async () => {
    const { GET } = await import("@/app/media/[id]/route");
    const res = await GET(new Request("http://localhost/media/x"), { params: Promise.resolve({ id: "0b7c7e2e-1a2b-4c3d-8e9f-0123456789ab" }) });
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("the local upload route refuses a request without an owner session", async () => {
    process.env.STORAGE_DRIVER = "local";
    const { PUT } = await import("@/app/media/upload/route");
    const { NextRequest } = await import("next/server");
    const res = await PUT(new NextRequest("http://localhost/media/upload?key=incoming/x", { method: "PUT", body: "x" }));
    expect(res.status).toBe(401);
  });
});
