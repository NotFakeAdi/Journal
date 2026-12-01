import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { exportTrades, toCsv } from "@/lib/journal/server/export";

export async function GET(request: NextRequest) {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const params = request.nextUrl.searchParams;
  const accountId = params.get("accountId");
  if (!accountId) return NextResponse.json({ error: "accountId is required" }, { status: 400 });
  const format = params.get("format") === "json" ? "json" : "csv";
  const rows = await exportTrades({ accountId });
  if (format === "json") return NextResponse.json(rows);
  return new NextResponse(toCsv(rows), { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="account-trades.csv"' } });
}
