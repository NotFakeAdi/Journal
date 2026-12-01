import Link from "next/link";
import { formatMonthKey } from "@/components/journal/format";
import { Badge } from "@/components/ui/ui";
import { REVIEW_KINDS, REVIEW_SCOPES, type ReviewKind, type ReviewScope } from "@/lib/journal/constants";
import { rangeLabel } from "@/lib/journal/reports";
import type { TimelineEntry } from "@/lib/journal/server/reviews";
import { KIND_LABELS, SCOPE_LABELS, reviewHref } from "./format";
import { OpenPeriodButton } from "./open-period";

/** Segmented filters as plain links (server-rendered, work without JS). */
export function ReviewFilters({ kind, scope }: { kind: ReviewKind; scope: ReviewScope }) {
  return (
    <div className="flex flex-wrap gap-4">
      <Segmented label="Review" items={REVIEW_KINDS.map((k) => ({ key: k, label: KIND_LABELS[k], href: `/reviews?kind=${k}&scope=${scope}` }))} active={kind} />
      <Segmented label="Scope" items={REVIEW_SCOPES.map((s) => ({ key: s, label: SCOPE_LABELS[s], href: `/reviews?kind=${kind}&scope=${s}` }))} active={scope} />
    </div>
  );
}

function Segmented({ label, items, active }: { label: string; items: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <nav aria-label={label} className="inline-flex border border-rule-soft">
      {items.map((item, i) => {
        const on = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={on ? "page" : undefined}
            className={`px-3.5 py-1.5 text-[0.8125rem] transition-colors motion-reduce:transition-none ${i ? "border-l border-rule-soft" : ""} ${
              on ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2 hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function TimelineChip({ state }: { state: TimelineEntry["state"] }) {
  if (state === "complete") return <Badge tone="published">Complete</Badge>;
  if (state === "provisional") return <Badge tone="warning">Provisional</Badge>;
  if (state === "in_progress") return <Badge tone="neutral">Not complete</Badge>;
  return <Badge tone="draft">Not started</Badge>;
}

/** Reviews newest first, grouped by month (weekly) or year (monthly). Recent periods with no review show as "Not started". */
export function ReviewTimeline({ entries, kind, scope }: { entries: TimelineEntry[]; kind: ReviewKind; scope: ReviewScope }) {
  if (!entries.length) {
    return <p className="py-6 text-sm text-muted">No reviews yet.</p>;
  }
  const groups = new Map<string, TimelineEntry[]>();
  for (const e of entries) {
    const key = kind === "weekly" ? e.periodStart.slice(0, 7) : e.periodStart.slice(0, 4);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return (
    <div className="space-y-8">
      {[...groups].map(([key, list]) => (
        <section key={key} aria-labelledby={`tl-${key}`}>
          <h2 id={`tl-${key}`} className="label border-b border-ink pb-2 text-ink">
            {kind === "weekly" ? formatMonthKey(key) : key}
          </h2>
          <ol className="divide-y divide-rule-soft">
            {list.map((e) => (
              <li key={e.periodStart} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1">
                  {e.review ? (
                    <Link href={reviewHref(e.review.id)} className="voice-title text-[0.9375rem] text-ink hover:underline hover:underline-offset-4">
                      {e.label}
                    </Link>
                  ) : (
                    <span className="voice-title text-[0.9375rem] text-ink-2">{e.label}</span>
                  )}
                  <p className="meta mt-0.5 normal-case tracking-normal">
                    {rangeLabel(e.periodStart, e.periodEnd, true)}
                    {e.periodStatus === "provisional" ? ` · ${kind === "weekly" ? "week" : "month"} to date` : ""}
                    {e.review ? ` · ${e.review.written} of ${e.review.sections} sections written` : ""}
                  </p>
                </div>
                <TimelineChip state={e.state} />
                {e.review ? (
                  <Link href={reviewHref(e.review.id)} className="text-[0.8125rem] text-ink underline decoration-rule-soft underline-offset-4 hover:decoration-ink">
                    Open
                  </Link>
                ) : (
                  <OpenPeriodButton kind={kind} scope={scope} periodStart={e.periodStart} variant="link">
                    Start
                  </OpenPeriodButton>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
