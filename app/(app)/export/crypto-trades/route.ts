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
  const format = params.get("format") === "json" ? "json" : "csv";
  const rows = await exportTrades({ assetClass: "crypto", accountId: params.get("accountId") ?? undefined, from: params.get("from") ?? undefined, to: params.get("to") ?? undefined });
  if (format === "json") return NextResponse.json(rows);
  return new NextResponse(toCsv(rows), { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="crypto-trades.csv"' } });
}
