import { formatR } from "@/components/journal/format";

/**
 * Small monochrome bar chart of R per bucket (day or week). Bars rise above
 * or fall below a zero line; the sign is also printed, so the chart never
 * relies on colour. Pure SVG, no client JS.
 */
export function RBars({ rows, title }: { rows: { label: string; r: number | null; sub?: string }[]; title: string }) {
  if (!rows.length) return <p className="meta text-muted">No closed trades in this period.</p>;
  const width = 640;
  const height = 160;
  const pad = 18;
  const max = Math.max(0.5, ...rows.map((r) => Math.abs(r.r ?? 0)));
  const slot = (width - pad * 2) / rows.length;
  const barW = Math.min(48, slot * 0.6);
  const zero = height / 2;
  const scale = (height / 2 - pad) / max;
  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-40 w-full" role="img" aria-label={title} preserveAspectRatio="none">
        <title>{title}</title>
        <line x1={pad} x2={width - pad} y1={zero} y2={zero} stroke="var(--rule)" strokeWidth={1} />
        {rows.map((row, i) => {
          const v = row.r ?? 0;
          const h = Math.abs(v) * scale;
          const x = pad + slot * i + (slot - barW) / 2;
          const y = v >= 0 ? zero - h : zero;
          return (
            <g key={i}>
              <rect x={x} y={y} width={barW} height={Math.max(h, row.r === null ? 0 : 1)} fill={v >= 0 ? "var(--ink)" : "none"} stroke="var(--ink)" strokeWidth={1} />
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 grid gap-1" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((row, i) => (
          <span key={i} className="meta min-w-0 truncate text-center normal-case tracking-normal">
            <span className="block truncate text-muted">{row.label}</span>
            <span className="tabular block text-ink">{formatR(row.r)}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
