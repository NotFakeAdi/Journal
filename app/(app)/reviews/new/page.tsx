import type { Metadata } from "next";
import { Suspense } from "react";
import { NewReviewForm } from "@/components/reviews/open-period";
import { PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { REVIEW_KINDS, REVIEW_SCOPES, type ReviewKind, type ReviewScope } from "@/lib/journal/constants";
import { defaultReviewPeriod } from "@/lib/journal/reports";
import { journalToday } from "@/lib/journal/server/reviews";

export const metadata: Metadata = { title: "New review" };

export default function NewReviewPage({ searchParams }: PageProps<"/reviews/new">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Reviews" title="New review" description="Pick the period. If a review for it already exists, it opens instead — there is only ever one per period." />
      <Suspense fallback={<PanelSkeleton lines={5} />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/reviews/new">["searchParams"] }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const kind: ReviewKind = (REVIEW_KINDS as readonly string[]).includes(String(sp.kind)) ? (sp.kind as ReviewKind) : "weekly";
  const scope: ReviewScope = (REVIEW_SCOPES as readonly string[]).includes(String(sp.scope)) ? (sp.scope as ReviewScope) : "forex";
  const { today, timeZone } = await journalToday();
  const defaults = { weekly: defaultReviewPeriod("weekly", today).start, monthly: defaultReviewPeriod("monthly", today).start };
  return (
    <div className="space-y-4">
      <NewReviewForm kind={kind} scope={scope} today={today} defaults={defaults} />
      <p className="meta normal-case tracking-normal text-muted">
        Today is {today} in the journal time zone ({timeZone}).
      </p>
    </div>
  );
}
