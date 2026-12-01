import { NextResponse, type NextRequest } from "next/server";
import { requireOwner } from "@/lib/auth/dal";
import { exportTransactions, toCsv } from "@/lib/journal/server/export";

export async function GET(request: NextRequest) {
  try {
    await requireOwner();
  } catch {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const format = request.nextUrl.searchParams.get("format") === "json" ? "json" : "csv";
  const rows = await exportTransactions();
  if (format === "json") return NextResponse.json(rows);
  return new NextResponse(toCsv(rows), { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="transactions.csv"' } });
}
