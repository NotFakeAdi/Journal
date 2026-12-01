import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { KIND_LABELS, SCOPE_LABELS, reviewHref } from "@/components/reviews/format";
import { PrintButton } from "@/components/reviews/print-button";
import { ReviewReportView } from "@/components/reviews/review-report";
import { PanelSkeleton } from "@/components/ui/skeletons";
import { requireOwnerPage } from "@/lib/auth/dal";
import type { ReviewKind, ReviewScope } from "@/lib/journal/constants";
import { rangeLabel } from "@/lib/journal/reports";
import { getReview, getReviewReport, sectionsFor } from "@/lib/journal/server/reviews";

export const metadata: Metadata = { title: "Review · print" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * Print stylesheet: only the review is printed (the app shell is hidden),
 * on a light graphite palette for paper — graphite values only.
 */
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 16mm 14mm; }
  :root {
    --paper: #f8f7f4; --paper-2: #ecebe8; --ink: #1f1e1c; --ink-2: #3b3a38; --muted: #6d6c69;
    --rule: #878683; --rule-soft: #bfbdbb; --accent: #1f1e1c; --success: #1f1e1c; --danger: #535250;
    color-scheme: light;
  }
  html, body { background: #f8f7f4 !important; }
  body * { visibility: hidden; }
  #review-print, #review-print * { visibility: visible; }
  #review-print { position: absolute; left: 0; top: 0; width: 100%; padding: 0; }
  #review-print .no-print { display: none !important; }
  #review-print a { text-decoration: none; }
  #review-print .review-block, #review-print table, #review-print .reflection-item { break-inside: avoid; }
  #review-print h1, #review-print h2, #review-print h3 { break-after: avoid; }
}
`;

export default function ReviewPrintPage({ params }: PageProps<"/reviews/[id]/print">) {
  return (
    <Suspense fallback={<PanelSkeleton lines={10} />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: PageProps<"/reviews/[id]/print">["params"] }) {
  await requireOwnerPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const review = await getReview(id);
  if (!review) notFound();
  const kind = review.kind as ReviewKind;
  const scope = review.scope as ReviewScope;
  const { report, timeZone, generatedAt } = await getReviewReport(kind, scope, review.periodStart);
  const sections = sectionsFor(kind);
  const reflection = review.reflection ?? {};

  return (
    <article id="review-print" className="mx-auto max-w-4xl bg-paper text-ink">
      <style>{PRINT_CSS}</style>
      <div className="no-print mb-6 flex items-center justify-between gap-3 border border-rule-soft px-4 py-3">
        <Link href={reviewHref(review.id)} className="text-[0.8125rem] text-ink underline decoration-rule-soft underline-offset-4 hover:decoration-ink">
          ← Back to the review
        </Link>
        <div className="flex items-center gap-3">
          <span className="meta normal-case tracking-normal">Choose “Save as PDF” in the print dialog.</span>
          <PrintButton />
        </div>
      </div>

      <header className="border-b border-ink pb-4">
        <p className="label text-muted">
          {KIND_LABELS[kind]} review · {SCOPE_LABELS[scope]}
        </p>
        <h1 className="headline mt-2 text-3xl">{review.title || report.period.label}</h1>
        <p className="meta mt-2 normal-case tracking-normal">
          {rangeLabel(review.periodStart, review.periodEnd, true)} · {report.status === "provisional" ? `PROVISIONAL — figures to ${report.asOf}` : review.completedAt ? `Completed ${review.completedAt.toISOString().slice(0, 10)}` : "Period ended, review not marked complete"} ·
          Generated {generatedAt.slice(0, 16).replace("T", " ")} UTC · time zone {timeZone}
        </p>
      </header>

      <section className="mt-8">
        <h2 className="label mb-4 text-ink">Performance report</h2>
        <ReviewReportView report={report} print />
      </section>

      <section className="mt-10 border-t border-ink pt-3">
        <h2 className="label text-ink">Personal reflection</h2>
        <div className="mt-5 space-y-6">
          {sections.map(([key, label]) => (
            <div key={key} className="reflection-item">
              <h3 className="text-[0.9375rem] font-semibold">{label}</h3>
              {reflection[key]?.trim() ? (
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{reflection[key]}</p>
              ) : (
                <p className="mt-1.5 text-sm text-muted">Not written.</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <p className="meta mt-10 border-t border-rule-soft pt-3 normal-case tracking-normal">
        Self-recorded trading-journal figures, computed from closed trades. Drawdown is closed-trade drawdown. Not financial advice.
      </p>
    </article>
  );
}
