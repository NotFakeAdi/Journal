import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { logActivity } from "@/lib/activity";
import { buildBackup } from "@/lib/journal/server/export";

/**
 * The complete JSON backup (format 4: every journal table, the media manifest;
 * never secrets, sessions, devices or shares). Trades in Recently deleted are
 * left out unless `?includeDeleted=1`. Each download is recorded, because
 * "Replace everything" on restore requires a fresh backup first.
 */
export async function GET(request?: NextRequest) {
  let user: { id: string };
  try {
    ({ user } = await requireOwner());
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const includeDeleted = request?.nextUrl.searchParams.get("includeDeleted") === "1";
  const backup = await buildBackup({ includeDeleted });
  await logActivity({
    userId: user.id,
    action: "journal.changed",
    entityType: "backup_download",
    summary: `Downloaded a complete backup${includeDeleted ? " (with recently deleted trades)" : ""}`,
  });
  const stamp = backup.exportedAt.slice(0, 10);
  return new NextResponse(JSON.stringify(backup), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="journal-backup-${stamp}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
