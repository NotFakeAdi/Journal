import { EquityCurve } from "@/components/journal/EquityCurve";
import { formatDateKey } from "@/components/journal/format";
import { REPORT_SCOPE_LABELS, type ShareView } from "@/lib/share/types";
import { GuestSection, ReportFigures } from "./report-figures";

type ReportView = Extract<ShareView, { kind: "report" }>;

/** Read-only shared report: summary figures and one closed-trade equity curve per currency. */
export function SharedReportView({ view }: { view: ReportView }) {
  return (
    <article>
      <header>
        <p className="label text-muted">Report · {REPORT_SCOPE_LABELS[view.scope]}</p>
        <h1 className="headline mt-3 text-[2.2rem] leading-[1] sm:text-5xl">{view.title}</h1>
        <p className="meta mt-3 normal-case tracking-normal text-muted">
          {formatDateKey(view.from)} to {formatDateKey(view.to)} · closed trades only
        </p>
      </header>

      {(view.curves ?? []).map((c) => (
        <GuestSection key={c.currency} title={`Equity curve · ${c.currency}`} description="Cumulative closed-trade P&L, in trade order.">
          <EquityCurve points={c.points} currency={c.currency} title={`Cumulative closed-trade P&L in ${c.currency}`} />
        </GuestSection>
      ))}

      <ReportFigures report={view.report} />
    </article>
  );
}
