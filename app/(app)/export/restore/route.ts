import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { invalidate, TAGS } from "@/lib/revalidate";
import { JournalError, logJournal } from "@/lib/journal/server/common";
import { parseBackup, previewRestore, restoreBackup } from "@/lib/journal/server/restore";

/**
 * POST a backup JSON file. `?mode=preview` (default) validates it and reports
 * what would be restored and whether this journal is empty enough to take it;
 * `?mode=restore` restores it in one transaction. Owner only. A route handler
 * (not a Server Action) so backups larger than the action body limit work.
 */

const MAX_BYTES = 60 * 1024 * 1024;

export async function POST(request: NextRequest) {
  let user: { id: string };
  try {
    ({ user } = await requireOwner());
  } catch {
    return NextResponse.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  }

  // Same-origin only (the owner cookie is SameSite=Lax as well).
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ ok: false, error: "Cross-site request refused." }, { status: 403 });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) return NextResponse.json({ ok: false, error: "That file is larger than 60 MB." }, { status: 413 });

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return NextResponse.json({ ok: false, error: "That file is larger than 60 MB." }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "That file isn't valid JSON. Choose the .json file the backup download produced." }, { status: 400 });
  }

  const mode = request.nextUrl.searchParams.get("mode") === "restore" ? "restore" : "preview";
  try {
    const parsed = parseBackup(body);
    if (mode === "preview") return NextResponse.json({ ok: true, preview: await previewRestore(parsed) });
    const result = await restoreBackup(parsed);
    invalidate([TAGS.journal, TAGS.media], "route");
    const total = Object.values(result.inserted).reduce((s, n) => s + (n ?? 0), 0);
    await logJournal(user.id, `Restored a backup (${result.inserted.tjTrades ?? 0} trades, ${total} records)`, "backup");
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    if (err instanceof JournalError) return NextResponse.json({ ok: false, error: err.message }, { status: 422 });
    console.error(err);
    return NextResponse.json({ ok: false, error: "Something went wrong; nothing was restored." }, { status: 500 });
  }
}
