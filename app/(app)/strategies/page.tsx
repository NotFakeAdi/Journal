import type { Metadata } from "next";
import { Suspense } from "react";
import { StrategyManager, type StrategyRow } from "@/components/app/config/strategy-manager";
import { TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listStrategies, strategyStats } from "@/lib/journal/server/strategies";

export const metadata: Metadata = { title: "Strategies & setups" };

export default function StrategiesPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Configuration" title="Strategies & setups" description="Reusable plays, with performance pulled straight from your trades." />
      <Suspense fallback={<TableSkeleton rows={5} cols={8} />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const strategies = await listStrategies();
  const rows: StrategyRow[] = await Promise.all(
    strategies.map(async (s) => ({ ...s, kind: s.kind as "strategy" | "setup", stats: await strategyStats(s.id) })),
  );
  return <StrategyManager strategies={rows} />;
}
