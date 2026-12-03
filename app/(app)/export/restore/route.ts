import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { invalidate, TAGS } from "@/lib/revalidate";
import { JournalError, logJournal } from "@/lib/journal/server/common";
import { parseBackup, previewRestore, recentBackupDownloaded, restoreBackup, type RestoreOptions } from "@/lib/journal/server/restore";

/**
 * POST a backup. `?mode=preview` (default) validates it and reports, per
 * table, new records, exact duplicates and conflicts, plus the media check;
 * `?mode=restore` restores it in one transaction. Owner only. A route handler
 * (not a Server Action) so backups larger than the action body limit work.
 *
 * Body: the backup JSON itself (restores with the safe default, "add"), or
 * multipart form data with `file` and `options` (JSON: { mode, bulk,
 * resolutions, confirm }). "replace" needs confirm = "REPLACE" and a complete
 * backup downloaded in the last hour.
 */

const MAX_BYTES = 60 * 1024 * 1024;

const optionsSchema = z.object({
  mode: z.enum(["add", "resolve", "replace"]).default("add"),
  bulk: z.enum(["mine", "theirs"]).optional(),
  resolutions: z.record(z.string().max(200), z.enum(["mine", "theirs"])).optional(),
  confirm: z.string().max(20).optional(),
});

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
  if (declared > MAX_BYTES + 1024 * 1024) return NextResponse.json({ ok: false, error: "That file is larger than 60 MB." }, { status: 413 });

  let body: unknown;
  let options: RestoreOptions = { mode: "add" };
  try {
    let text: string;
    if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof Blob)) return NextResponse.json({ ok: false, error: "Choose the backup .json file." }, { status: 400 });
      if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, error: "That file is larger than 60 MB." }, { status: 413 });
      text = await file.text();
      const raw = form.get("options");
      if (typeof raw === "string" && raw) {
        const parsed = optionsSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) return NextResponse.json({ ok: false, error: "The restore options couldn't be read." }, { status: 400 });
        options = parsed.data;
      }
    } else {
      text = await request.text();
    }
    if (text.length > MAX_BYTES) return NextResponse.json({ ok: false, error: "That file is larger than 60 MB." }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "That file isn't valid JSON. Choose the .json file the backup download produced." }, { status: 400 });
  }

  const mode = request.nextUrl.searchParams.get("mode") === "restore" ? "restore" : "preview";
  try {
    const parsed = parseBackup(body);
    if (mode === "preview") return NextResponse.json({ ok: true, preview: await previewRestore(parsed) });
    if (options.mode === "replace") {
      if (options.confirm !== "REPLACE") return NextResponse.json({ ok: false, error: "Type REPLACE to confirm replacing everything. Nothing was changed." }, { status: 422 });
      if (!(await recentBackupDownloaded(60))) {
        return NextResponse.json({ ok: false, error: "Download a backup of the current journal first (within the last hour). Nothing was changed." }, { status: 422 });
      }
    }
    const result = await restoreBackup(parsed, options);
    invalidate([TAGS.journal, TAGS.media], "route");
    const sum = (t: Record<string, number | undefined>) => Object.values(t).reduce<number>((s, n) => s + (n ?? 0), 0);
    await logJournal(
      user.id,
      `Restored a backup (${options.mode}): ${sum(result.inserted)} added, ${sum(result.updated)} replaced, ${sum(result.skippedDuplicates)} duplicates skipped, ${sum(result.keptMine)} kept${options.mode === "replace" ? `, ${sum(result.wiped)} wiped first` : ""}`,
      "backup",
    );
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    if (err instanceof JournalError) return NextResponse.json({ ok: false, error: err.message }, { status: 422 });
    console.error(err);
    return NextResponse.json({ ok: false, error: "Something went wrong; nothing was restored." }, { status: 500 });
  }
}
