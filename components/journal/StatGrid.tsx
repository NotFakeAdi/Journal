import type { ReactNode } from "react";

export type Stat = { label: string; value: ReactNode; tone?: "pnl" | "neutral"; sub?: ReactNode };

/**
 * A row of labelled figures (win rate, profit factor, expectancy…), hairline
 * dividers between them: up to 2 per row on phones, 3 on tablets, 6 on wide
 * screens. Cells grow to fill their row, so a short row never leaves empty
 * (divider-coloured) cells behind.
 */
export function StatGrid({ stats }: { stats: Stat[] }) {
  return (
    // Columns follow the grid's own width (container queries), not the window's: in a narrow panel
    // such as the share preview a window-based 6-column layout cut the figures off.
    <div className="@container">
    <dl className="flex flex-wrap gap-px bg-rule-soft">
      {stats.map((s, i) => (
        <div key={i} className="min-w-0 grow basis-[calc(50%-1px)] bg-paper p-4 @lg:basis-[calc(33.333%-1px)] @4xl:basis-[calc(16.666%-1px)]">
          <dt className="label text-muted">{s.label}</dt>
          <dd className="meta tabular mt-2 break-words text-xl text-ink normal-case tracking-normal">{s.value}</dd>
          {s.sub ? <dd className="meta mt-1 text-muted normal-case tracking-normal">{s.sub}</dd> : null}
        </div>
      ))}
    </dl>
    </div>
  );
}
