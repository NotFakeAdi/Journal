import type { Metadata } from "next";
import { Suspense } from "react";
import { DashboardPageBody } from "@/components/app/dashboard/dashboard-page";
import { Bone, PanelSkeleton, StatStripSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Crypto dashboard" };

export default function CryptoDashboardPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Crypto" title="Crypto dashboard" description="Key stats, equity curve and recent activity for the crypto division." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Content />
      </Suspense>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <StatStripSkeleton count={4} />
      <Bone className="h-48 w-full" />
      <PanelSkeleton lines={5} />
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  return <DashboardPageBody assetClass="crypto" />;
}
