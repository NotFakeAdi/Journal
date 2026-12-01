import type { Metadata } from "next";
import { Suspense } from "react";
import { ReviewFilters, ReviewTimeline } from "@/components/reviews/review-timeline";
import { PeriodPicker } from "@/components/reviews/open-period";
import { KIND_LABELS, SCOPE_LABELS } from "@/components/reviews/format";
import { LinkButton } from "@/components/ui/link-button";
import { PanelSkeleton, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { REVIEW_KINDS, REVIEW_SCOPES, type ReviewKind, type ReviewScope } from "@/lib/journal/constants";
import { getReviewTimeline, journalToday } from "@/lib/journal/server/reviews";

export const metadata: Metadata = { title: "Reviews" };

function parse(sp: Record<string, string | string[] | undefined>): { kind: ReviewKind; scope: ReviewScope } {
  const k = typeof sp.kind === "string" ? sp.kind : "";
  const s = typeof sp.scope === "string" ? sp.scope : "";
  return {
    kind: (REVIEW_KINDS as readonly string[]).includes(k) ? (k as ReviewKind) : "weekly",
    scope: (REVIEW_SCOPES as readonly string[]).includes(s) ? (s as ReviewScope) : "forex",
  };
}

export default function ReviewsPage({ searchParams }: PageProps<"/reviews">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Journal"
        title="Reviews"
        description="Weekly and monthly reviews. The performance report is computed from your trades each time; only your written reflection is stored."
        actions={
          <Suspense fallback={null}>
            <NewReviewLink searchParams={searchParams} />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton rows={8} cols={3} />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewReviewLink({ searchParams }: { searchParams: PageProps<"/reviews">["searchParams"] }) {
  const { kind, scope } = parse(await searchParams);
  return (
    <LinkButton href={`/reviews/new?kind=${kind}&scope=${scope}`} variant="primary">
      New review
    </LinkButton>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/reviews">["searchParams"] }) {
  await requireOwnerPage();
  const { kind, scope } = parse(await searchParams);
  const [{ entries }, { today, timeZone }] = await Promise.all([getReviewTimeline(kind, scope), journalToday()]);

  return (
    <div className="space-y-6">
      <ReviewFilters kind={kind} scope={scope} />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ReviewTimeline entries={entries} kind={kind} scope={scope} />
        <aside className="space-y-6">
          <section className="border-t border-ink pt-3">
            <h2 className="label text-ink">Open any period</h2>
            <p className="mt-1 text-[0.8125rem] text-muted">
              {KIND_LABELS[kind]} · {SCOPE_LABELS[scope]}. Opens the review, or starts one if there is none.
            </p>
            <div className="mt-4">
              <Suspense fallback={<PanelSkeleton lines={2} />}>
                <PeriodPicker kind={kind} scope={scope} today={today} />
              </Suspense>
            </div>
          </section>
          <p className="meta normal-case tracking-normal text-muted">
            Dates follow the journal time zone ({timeZone}); today is {today}. A period that has not ended is provisional and cannot be marked complete.
          </p>
        </aside>
      </div>
    </div>
  );
}
