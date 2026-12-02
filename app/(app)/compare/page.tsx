import type { Metadata } from "next";
import { Suspense } from "react";
import { ComparePageBody, type CompareSearchParams } from "@/components/app/compare/compare-page";
import { Bone, PanelSkeleton } from "@/components/ui/skeletons";
import { Notice, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { checkCompareSelection } from "@/lib/journal/writing-validation";

export const metadata: Metadata = { title: "Compare trades" };

export default function ComparePage({ searchParams }: PageProps<"/compare">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Journal" title="Compare trades" description="Pick any two trades — Forex or Crypto — and see them side by side." />
      <Suspense fallback={<CompareSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function CompareSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <Bone className="h-16 w-full" />
      <div className="grid gap-4 sm:grid-cols-2">
        <PanelSkeleton lines={8} />
        <PanelSkeleton lines={8} />
      </div>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/compare">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as CompareSearchParams;
  // The picker inputs themselves live in ComparePageBody (components/app/compare/compare-page.tsx,
  // owned by another agent); this guards their result without touching that file.
  const selfCompare = checkCompareSelection(params.a ?? "", params.b ?? "");
  return (
    <>
      {selfCompare ? <Notice tone="error">{selfCompare.message}</Notice> : null}
      <ComparePageBody searchParams={params} />
    </>
  );
}
