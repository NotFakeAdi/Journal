import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { buildBackup } from "@/lib/journal/server/export";

export async function GET() {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const backup = await buildBackup();
  const stamp = backup.exportedAt.slice(0, 10);
  return new NextResponse(JSON.stringify(backup), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="journal-backup-${stamp}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
