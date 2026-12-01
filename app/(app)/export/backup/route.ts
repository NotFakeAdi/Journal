import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { exportFullBackup } from "@/lib/journal/server/export";

export async function GET() {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const backup = await exportFullBackup();
  return new NextResponse(JSON.stringify({ exportedAt: new Date().toISOString(), tables: backup }), {
    headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="trading-journal-backup.json"' },
  });
}
