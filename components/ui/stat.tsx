import Link from "next/link";
import type { ReactNode } from "react";
import { cn, formatNumber, percentChange } from "./format";

/**
 * Editorial stat tiles: mono label, big serif numeral, a quiet sub-line.
 * No hooks, so they render in Server Components. Lay them out inside
 * <StatStrip>, which draws the hairline rules between tiles.
 */

const STRIP_COLS = {
  4: "grid-cols-2 lg:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-5",
} as const;

export function StatStrip({ children, cols = 5, className }: { children: ReactNode; cols?: 4 | 5; className?: string }) {
  // Each tile draws a left + top hairline; the negative margins tuck the
  // outermost ones under the clipped edge, so rules only appear *between* tiles.
  return (
    <div className={cn("overflow-hidden border-y border-ink", className)}>
      <dl className={cn("-ml-px -mt-px grid [&>div]:border-l [&>div]:border-t [&>div]:border-rule-soft", STRIP_COLS[cols])}>{children}</dl>
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  href,
  className,
}: {
  label: string;
  value: number | string;
  sub?: ReactNode;
  href?: string;
  className?: string;
}) {
  const numeral = (
    <dd className="headline mt-3 text-[2.75rem] leading-none md:text-5xl">{typeof value === "number" ? formatNumber(value) : value}</dd>
  );
  return (
    <div className={cn("flex min-w-0 flex-col px-4 py-5 md:px-5", className)}>
      <dt className="meta">{href ? <Link href={href} className="hover:text-ink hover:underline hover:underline-offset-4">{label}</Link> : label}</dt>
      {numeral}
      {sub ? <dd className="mt-2 text-[0.8125rem] leading-snug text-muted">{sub}</dd> : null}
    </div>
  );
}

/** "↑ 12% vs previous 30 days" — direction is spelled out for screen readers. */
export function Delta({ current, previous, period }: { current: number; previous: number; period: string }) {
  const change = percentChange(current, previous);
  if (change === null) {
    return (
      <span>
        <span className="font-mono text-xs text-ink">New</span> — nothing in the previous {period}
      </span>
    );
  }
  const rounded = Math.round(change);
  if (rounded === 0) {
    return (
      <span>
        <span className="font-mono text-xs text-ink-2">→ 0%</span> vs previous {period}
      </span>
    );
  }
  const up = rounded > 0;
  return (
    <span>
      <span className={cn("font-mono text-xs", up ? "text-success" : "text-danger")}>
        <span aria-hidden>{up ? "↑" : "↓"}</span>
        <span className="sr-only">{up ? "Up" : "Down"}</span> {formatNumber(Math.abs(rounded))}%
      </span>{" "}
      vs previous {period}
      <span className="sr-only"> ({formatNumber(previous)})</span>
    </span>
  );
}
