import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { invalidate, TAGS } from "@/lib/revalidate";
import { JournalError, logJournal } from "@/lib/journal/server/common";
import { buildMediaArchiveStream } from "@/lib/journal/server/export";
import { restoreMediaArchive, streamLines } from "@/lib/journal/server/restore";

/**
 * GET: the media archive, every image file as { id, mime, sha256, base64 },
 * streamed one file at a time. POST: restore one (the request body is read
 * line by line, each file hash-checked and written through lib/storage; a
 * file already present is never overwritten). Owner only.
 */

export async function GET() {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(buildMediaArchiveStream(), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="journal-media-${stamp}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export async function POST(request: NextRequest) {
  let user: { id: string };
  try {
    ({ user } = await requireOwner());
  } catch {
    return NextResponse.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ ok: false, error: "Cross-site request refused." }, { status: 403 });
  }
  if (!request.body) return NextResponse.json({ ok: false, error: "Choose the media archive .json file." }, { status: 400 });
  try {
    const result = await restoreMediaArchive(streamLines(request.body));
    invalidate([TAGS.media], "route");
    await logJournal(user.id, `Restored a media archive: ${result.written} file(s) written, ${result.alreadyPresent} already present`, "backup");
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    if (err instanceof JournalError) return NextResponse.json({ ok: false, error: err.message }, { status: 422 });
    console.error(err);
    return NextResponse.json({ ok: false, error: "Something went wrong reading the media archive." }, { status: 500 });
  }
}
