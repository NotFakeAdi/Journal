import { ReviewReportView } from "@/components/reviews/review-report";
import { REPORT_SCOPE_LABELS, type ShareView } from "@/lib/share/types";
import { GuestSection } from "./report-figures";

type ReviewView = Extract<ShareView, { kind: "review" }>;

/**
 * Read-only shared review: the owner's own review report (recomputed from
 * trades on every view, same provisional/ended status), followed by the
 * written reflection. Rendered with `print` so trade references are plain
 * text, never links into the owner app; the projection already removed
 * trade ids and slugs.
 */
export function SharedReviewView({ view }: { view: ReviewView }) {
  const { report } = view;
  const status =
    report.status === "provisional"
      ? `Provisional: the period has not ended, figures run to ${report.asOf ?? report.today}`
      : view.completed
        ? "Completed"
        : report.status === "ended"
          ? "Period ended"
          : null;
  return (
    <article>
      <header>
        <p className="label text-muted">
          {view.reviewKind === "weekly" ? "Weekly review" : "Monthly review"} · {REPORT_SCOPE_LABELS[view.scope]}
        </p>
        <h1 className="headline mt-3 text-[2.2rem] leading-[1] sm:text-5xl">{view.title}</h1>
        <p className="meta mt-3 normal-case tracking-normal text-muted">
          {report.period.label}
          {status ? ` · ${status}` : null}
        </p>
      </header>

      <div className="mt-10">
        <ReviewReportView report={report} print />
      </div>

      <GuestSection title="Reflection">
        {view.reflection.length ? (
          <div className="space-y-8">
            {view.reflection.map((s) => (
              <div key={s.key}>
                <h3 className="label text-muted">{s.label}</h3>
                <p className="mt-2 max-w-[var(--measure)] whitespace-pre-line text-base leading-relaxed text-ink-2">{s.text}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No written reflection for this period.</p>
        )}
      </GuestSection>
    </article>
  );
}
