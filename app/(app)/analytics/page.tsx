import type { Metadata } from "next";
import { Suspense } from "react";
import { UnifiedAnalyticsPageBody, type UnifiedAnalyticsSearchParams } from "@/components/app/analytics/analytics-page";
import { Bone, PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Analytics" };

export default function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Journal" title="Analytics" description="Forex, Crypto or both — one filtered set of closed trades drives every figure below." />
      <Suspense fallback={<AnalyticsSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <Bone className="h-24 w-full" />
      <Bone className="h-48 w-full" />
      <PanelSkeleton lines={6} />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/analytics">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as UnifiedAnalyticsSearchParams;
  return <UnifiedAnalyticsPageBody searchParams={params} basePath="/analytics" />;
}
