import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalyticsPageBody, type AnalyticsSearchParams } from "@/components/app/analytics/analytics-page";
import { Bone, PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Crypto analytics" };

export default function CryptoAnalyticsPage({ searchParams }: PageProps<"/crypto/analytics">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Crypto" title="Analytics" description="Every figure here comes from one filtered set of closed crypto trades." />
      <Suspense fallback={<AnalyticsSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <Bone className="h-16 w-full" />
      <Bone className="h-40 w-full" />
      <PanelSkeleton lines={6} />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/crypto/analytics">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as AnalyticsSearchParams;
  return <AnalyticsPageBody assetClass="crypto" searchParams={params} basePath="/crypto/analytics" />;
}
