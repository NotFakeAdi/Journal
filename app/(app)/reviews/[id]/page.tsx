import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { KIND_LABELS, SCOPE_LABELS, listHref, periodWord, reviewHref } from "@/components/reviews/format";
import { OpenPeriodButton } from "@/components/reviews/open-period";
import { ReviewReportView } from "@/components/reviews/review-report";
import { ReviewWorkspace } from "@/components/reviews/review-workspace";
import { PanelSkeleton } from "@/components/ui/skeletons";
import { Notice, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import type { ReviewKind, ReviewScope } from "@/lib/journal/constants";
import { addDays } from "@/lib/journal/calc/time";
import { periodState, rangeLabel, shiftPeriod } from "@/lib/journal/reports";
import { getReview, getReviewByPeriod, getReviewReport, sectionsFor } from "@/lib/journal/server/reviews";
import { ReviewShareSlot } from "@/components/reviews/share-slot";

export const metadata: Metadata = { title: "Review" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ReviewPage({ params }: PageProps<"/reviews/[id]">) {
  return (
    <Suspense fallback={<PanelSkeleton lines={10} />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: PageProps<"/reviews/[id]">["params"] }) {
  await requireOwnerPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const review = await getReview(id);
  if (!review) notFound();
  const kind = review.kind as ReviewKind;
  const scope = review.scope as ReviewScope;
  const { report } = await getReviewReport(kind, scope, review.periodStart);
  const state = periodState({ start: review.periodStart, end: review.periodEnd }, report.today);
  const prev = shiftPeriod(kind, review.periodStart, -1);
  const next = shiftPeriod(kind, review.periodStart, 1);
  const nextStarted = periodState(next, report.today).status !== "future";
  const [prevReview, nextReview] = await Promise.all([getReviewByPeriod(kind, scope, prev.start), nextStarted ? getReviewByPeriod(kind, scope, next.start) : Promise.resolve(null)]);
  const endsOn = addDays(review.periodEnd, 1);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <>
            <Link href={listHref(kind, scope)} className="hover:text-ink">
              Reviews
            </Link>{" "}
            · {KIND_LABELS[kind]} · {SCOPE_LABELS[scope]}
          </>
        }
        title={review.title || report.period.label}
        description={`${rangeLabel(review.periodStart, review.periodEnd, true)} · Monday–Sunday weeks; dates in the journal time zone.`}
        actions={
          <nav aria-label="Period navigation" className="flex items-center gap-2">
            <PeriodLink kind={kind} scope={scope} start={prev.start} id={prevReview?.id ?? null}>
              ← Previous {periodWord(kind)}
            </PeriodLink>
            {nextStarted ? (
              <PeriodLink kind={kind} scope={scope} start={next.start} id={nextReview?.id ?? null}>
                Next {periodWord(kind)} →
              </PeriodLink>
            ) : (
              <span className="meta px-2 normal-case tracking-normal text-muted" aria-disabled="true">
                Next {periodWord(kind)} has not started
              </span>
            )}
          </nav>
        }
      />

      {state.status === "provisional" ? (
        <Notice tone="warning">
          <strong className="font-semibold">Provisional — {periodWord(kind)} to date.</strong> This {periodWord(kind)} ends on {review.periodEnd}. The figures cover{" "}
          {rangeLabel(review.periodStart, report.asOf ?? review.periodStart)} and will change until then; the review can be marked complete from {endsOn}.
        </Notice>
      ) : null}

      <ReviewWorkspace
        review={{
          id: review.id,
          kind,
          scope,
          periodStart: review.periodStart,
          reflection: review.reflection ?? {},
          completedAt: review.completedAt ? review.completedAt.toISOString() : null,
          updatedAt: review.updatedAt.toISOString(),
        }}
        sections={sectionsFor(kind)}
        periodStatus={state.status}
        canComplete={state.canComplete}
        endsOn={endsOn}
        report={<ReviewReportView report={report} />}
        share={<ReviewShareSlot kind={kind} id={review.id} title={`${KIND_LABELS[kind]} review · ${SCOPE_LABELS[scope]} · ${review.title}`} />}
      />
    </div>
  );
}

function PeriodLink({ kind, scope, start, id, children }: { kind: ReviewKind; scope: ReviewScope; start: string; id: string | null; children: ReactNode }) {
  if (id) {
    return (
      <Link href={reviewHref(id)} className="border border-rule-soft px-3 py-1.5 text-[0.8125rem] text-ink hover:bg-paper-2">
        {children}
      </Link>
    );
  }
  return (
    <OpenPeriodButton kind={kind} scope={scope} periodStart={start} variant="ghost">
      {children}
    </OpenPeriodButton>
  );
}
