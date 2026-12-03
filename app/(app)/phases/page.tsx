import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PhaseFilters } from "@/components/app/accounts/phase-filters";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { Badge, EmptyState, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { ASSET_CLASS_LABELS, type AssetClass, PHASE_STATUSES, type PhaseStatus } from "@/lib/journal/constants";
import { listPhases } from "@/lib/journal/server/accounts";
import { listFirms } from "@/lib/journal/server/firms";

export const metadata: Metadata = { title: "Challenge phases" };

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

const STATUS_TONE = {
  pending: "neutral",
  active: "success",
  passed: "published",
  failed: "archived",
  breached: "archived",
  expired: "archived",
  cancelled: "neutral",
} as const;

export default function PhasesPage({ searchParams }: PageProps<"/phases">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal · Account management"
        title="Challenge phases"
        description="Every phase across every account — evaluations, funded stages and everything in between."
      />
      <Suspense fallback={<PhasesSkeleton />}>
        <Phases searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function PhasesSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Bone className="h-10 w-full max-w-2xl" />
      <TableSkeleton rows={8} cols={5} />
    </div>
  );
}

async function Phases({ searchParams }: { searchParams: PageProps<"/phases">["searchParams"] }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const assetClass = first(sp.assetClass);
  const status = first(sp.status);
  const firmId = first(sp.firm);
  const filter = {
    assetClass: (["forex", "crypto"] as const).includes(assetClass as AssetClass) ? (assetClass as AssetClass) : undefined,
    status: (PHASE_STATUSES as readonly string[]).includes(status) ? (status as PhaseStatus) : undefined,
    firmId: firmId || undefined,
  };
  const [phases, firms] = await Promise.all([listPhases(filter), listFirms()]);

  return (
    <div className="space-y-6">
      <PhaseFilters value={{ assetClass, status, firmId }} firms={firms.map((f) => ({ id: f.id, name: f.name }))} />
      {phases.length === 0 ? (
        <EmptyState title="No phases match" description="Adjust the filters, or create a trading account to start its first phase." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-y border-ink">
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Account</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Phase</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Status</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Dates</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Starting</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Ending</th>
              </tr>
            </thead>
            <tbody>
              {phases.map((p) => (
                <tr key={p.id} className="border-b border-rule-soft align-top">
                  <td className="py-3 pr-4">
                    <Link href={`/accounts/${p.accountId}`} className="text-ink hover:underline hover:underline-offset-4">
                      {p.accountNickname}
                    </Link>
                    <p className="meta mt-0.5 normal-case">{p.firmName ?? "No firm"} · {ASSET_CLASS_LABELS[p.assetClass]}</p>
                  </td>
                  <td className="py-3 pr-4 text-ink-2">
                    {p.name}
                  </td>
                  <td className="py-3 pr-4">
                    <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs tabular text-ink-2">
                    {p.startedOn ?? "—"} → {p.endedOn ?? "—"}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">{p.startingBalance.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">{p.endingBalance === null ? "—" : p.endingBalance.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
