"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatMonthKey } from "@/components/journal/format";
import { Segmented } from "@/components/motion";
import { Badge } from "@/components/ui/ui";
import { REVIEW_KINDS, REVIEW_SCOPES, type ReviewKind, type ReviewScope } from "@/lib/journal/constants";
import { rangeLabel } from "@/lib/journal/reports";
import type { TimelineEntry } from "@/lib/journal/server/reviews";
import { KIND_LABELS, SCOPE_LABELS, reviewHref } from "./format";
import { OpenPeriodButton } from "./open-period";

/** Weekly/monthly and Forex/Crypto filters: animated `Segmented` controls that navigate on change (same `/reviews?kind=&scope=` URLs a link row used to produce, so the result is still a plain bookmarkable GET navigation). */
export function ReviewFilters({ kind, scope }: { kind: ReviewKind; scope: ReviewScope }) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-4">
      <Segmented
        label="Review"
        value={kind}
        options={REVIEW_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        onChange={(k) => router.push(`/reviews?kind=${k}&scope=${scope}`)}
      />
      <Segmented
        label="Scope"
        value={scope}
        options={REVIEW_SCOPES.map((s) => ({ value: s, label: SCOPE_LABELS[s] }))}
        onChange={(s) => router.push(`/reviews?kind=${kind}&scope=${s}`)}
      />
    </div>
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
