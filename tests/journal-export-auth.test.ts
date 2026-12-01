/**
 * An unauthenticated request to an export route handler must get 401, never
 * data. Mocks the session lookup rather than hitting a real session/cookie.
 */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({ getCurrentSession: vi.fn().mockResolvedValue(null) }));

describe("export route authentication", () => {
  it("returns 401 for an unauthenticated request to the all-trades export", async () => {
    const { GET } = await import("@/app/(app)/export/all-trades/route");
    const res = await GET(new NextRequest("https://admin.example.test/export/all-trades"));
    expect(res.status).toBe(401);
  });

  it("returns 401 for an unauthenticated request to the full backup export", async () => {
    const { GET } = await import("@/app/(app)/export/backup/route");
    const res = await GET();
    expect(res.status).toBe(401);
  });
});
