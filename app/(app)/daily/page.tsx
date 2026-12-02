import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { TableSkeleton } from "@/components/ui/skeletons";
import { Badge, PageHeader } from "@/components/ui/ui";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/lib/journal/constants";
import { zonedParts } from "@/lib/journal/calc/time";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { listDailyJournals } from "@/lib/journal/server/daily";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Daily journal" };

const COMPLIANCE_TONE: Record<string, "success" | "warning" | "archived" | "neutral"> = {
  yes: "success",
  partial: "warning",
  no: "archived",
};

export default function DailyListPage({ searchParams }: PageProps<"/daily">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal"
        title="Daily journal"
        description="Market outlook, plan and reflection — one private entry per asset class per day."
        actions={
          <Suspense fallback={null}>
            <NewEntryLink searchParams={searchParams} />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton rows={8} cols={3} />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function resolveAssetClass(searchParams: PageProps<"/daily">["searchParams"]): Promise<AssetClass> {
  const sp = await searchParams;
  return sp.assetClass === "crypto" ? "crypto" : "forex";
}

/** Today in the journal's time zone; rendered per request (the page shell is prerendered). */
async function NewEntryLink({ searchParams }: { searchParams: PageProps<"/daily">["searchParams"] }) {
  await requireOwnerPage();
  await connection();
  const [{ timeZone }, assetClass] = await Promise.all([loadJournalSettings(), resolveAssetClass(searchParams)]);
  const today = zonedParts(new Date(), timeZone).dateKey;
  return (
    <Link href={`/daily/${assetClass}/${today}`} className="border border-ink bg-ink px-4 py-2 text-sm text-paper hover:bg-ink-2">
      New entry
    </Link>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/daily">["searchParams"] }) {
  await requireOwnerPage();
  const assetClass = await resolveAssetClass(searchParams);
  const rows = await listDailyJournals({ assetClass });

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Asset class" className="flex border border-ink">
        {(["forex", "crypto"] as const).map((a) => (
          <Link
            key={a}
            href={`/daily?assetClass=${a}`}
            role="tab"
            aria-selected={assetClass === a}
            className={`h-10 px-4 text-sm leading-10 transition-colors ${assetClass === a ? "bg-ink text-paper" : "bg-paper text-ink hover:bg-paper-2"}`}
          >
            {ASSET_CLASS_LABELS[a]}
          </Link>
        ))}
      </div>

      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="label py-2 pr-4 font-semibold">
                  Date
                </th>
                <th scope="col" className="label py-2 pr-4 font-semibold">
                  Rule compliance
                </th>
                <th scope="col" className="label py-2 font-semibold">
                  Market outlook
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-rule-soft">
                  <td className="py-2 pr-4">
                    <Link href={`/daily/${r.assetClass}/${r.journalDate}`} className="hover:underline hover:underline-offset-4">
                      {r.journalDate}
                    </Link>
                  </td>
                  <td className="py-2 pr-4">
                    {r.ruleCompliance ? <Badge tone={COMPLIANCE_TONE[r.ruleCompliance] ?? "neutral"}>{r.ruleCompliance}</Badge> : <span className="text-muted">—</span>}
                  </td>
                  <td className="max-w-md truncate py-2 text-ink-2">{r.marketOutlook || <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-6 text-sm text-muted">No daily journal entries yet for {ASSET_CLASS_LABELS[assetClass]}.</p>
      )}
    </div>
  );
}
