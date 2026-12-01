import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { ASSET_CLASSES, type AssetClass } from "@/lib/journal/constants";
import { exportDailyJournals, toCsv } from "@/lib/journal/server/export";

export async function GET(request: NextRequest) {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const params = request.nextUrl.searchParams;
  const format = params.get("format") === "csv" ? "csv" : "json";
  const raw = params.get("assetClass");
  const assetClass = raw && (ASSET_CLASSES as readonly string[]).includes(raw) ? (raw as AssetClass) : undefined;
  const rows = await exportDailyJournals(assetClass);
  if (format === "csv") return new NextResponse(toCsv(rows), { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="daily-journals.csv"' } });
  return NextResponse.json(rows);
}
