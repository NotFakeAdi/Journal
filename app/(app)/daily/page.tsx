import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { TableSkeleton } from "@/components/ui/skeletons";
import { Badge, PageHeader, Select } from "@/components/ui/ui";
import { ASSET_CLASS_LABELS, JOURNAL_PUBLICATIONS, type AssetClass, type JournalPublication } from "@/lib/journal/constants";
import { zonedParts } from "@/lib/journal/calc/time";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { listDailyJournals } from "@/lib/journal/server/daily";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Daily journal" };

export default function DailyListPage({ searchParams }: PageProps<"/daily">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal"
        title="Daily journal"
        description="Market outlook, plan and reflection, one entry per asset class per day."
        actions={
          <Suspense fallback={null}>
            <NewEntryLink />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton rows={8} cols={4} />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Today in the journal's time zone; rendered per request (the page shell is prerendered). */
async function NewEntryLink() {
  await connection();
  const { timeZone } = await loadJournalSettings();
  const today = zonedParts(new Date(), timeZone).dateKey;
  return (
    <Link href={`/daily/forex/${today}`} className="border border-ink bg-ink px-4 py-2 text-sm text-paper hover:bg-ink-2">
      New entry
    </Link>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/daily">["searchParams"] }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const assetClass = (sp.assetClass as AssetClass) || undefined;
  const publication = (sp.publication as JournalPublication) || undefined;
  const rows = await listDailyJournals({ assetClass, publication });

  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Asset class</span>
          <Select name="assetClass" defaultValue={assetClass ?? ""} className="h-9 w-40">
            <option value="">Both</option>
            <option value="forex">{ASSET_CLASS_LABELS.forex}</option>
            <option value="crypto">{ASSET_CLASS_LABELS.crypto}</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Publication</span>
          <Select name="publication" defaultValue={publication ?? ""} className="h-9 w-40">
            <option value="">All</option>
            {JOURNAL_PUBLICATIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </label>
        <button type="submit" className="h-9 border border-ink px-4 text-sm hover:bg-paper-2">
          Apply
        </button>
      </form>

      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="label py-2 pr-4 font-semibold">
                  Date
                </th>
                <th scope="col" className="label py-2 pr-4 font-semibold">
                  Asset class
                </th>
                <th scope="col" className="label py-2 font-semibold">
                  Publication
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
                  <td className="py-2 pr-4">{ASSET_CLASS_LABELS[r.assetClass]}</td>
                  <td className="py-2">
                    <Badge tone={r.publication === "published" ? "published" : "neutral"}>{r.publication}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-6 text-sm text-muted">No daily journal entries yet.</p>
      )}
    </div>
  );
}
