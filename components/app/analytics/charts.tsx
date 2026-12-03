import { formatMoney } from "@/components/ui/format";

/**
 * Small SVG charts for the trading-journal analytics/dashboard pages. No
 * hooks, so they render in Server Components; values are printed beside the
 * marks (no hover state needed) and a visually hidden table carries the
 * same data for assistive tech.
 */

export function EquityCurveChart({ points, currency }: { points: { at: string; net: number; cumulative: number }[]; currency: string }) {
  if (!points.length) return <p className="py-6 text-sm text-muted">No closed trades yet.</p>;
  const width = 640;
  const height = 180;
  const pad = 10;
  const values = points.map((p) => p.cumulative);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const n = points.length;
  const x = (i: number) => (n <= 1 ? width / 2 : (i / (n - 1)) * width);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const zeroY = y(0);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.cumulative).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)},${zeroY} L${x(0).toFixed(1)},${zeroY} Z`;
  const last = points[n - 1];
  const up = last.cumulative >= 0;

  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="block h-44 w-full overflow-visible" aria-hidden>
        <line x1={0} x2={width} y1={zeroY} y2={zeroY} className="stroke-rule-soft" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={area} className={`journal-fill-in ${up ? "fill-success" : "fill-danger"}`} fillOpacity={0.08} />
        <path d={line} pathLength={1} fill="none" className={`journal-draw ${up ? "stroke-success" : "stroke-danger"}`} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <circle cx={x(n - 1)} cy={y(last.cumulative)} r={3.5} className={up ? "fill-success" : "fill-danger"} />
      </svg>
      <p className="meta mt-2">
        {formatMoney(last.cumulative)} {currency} cumulative over {n} closed trade{n === 1 ? "" : "s"}
      </p>
      <table className="sr-only">
        <caption>Equity curve, {currency}</caption>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <td>{p.at}</td>
              <td>{p.cumulative}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function NetBarChart({ rows, currency }: { rows: { label: string; net: number }[]; currency: string }) {
  if (!rows.length) return <p className="py-6 text-sm text-muted">No data for this period.</p>;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => {
        const pct = (Math.abs(r.net) / max) * 100;
        const up = r.net >= 0;
        return (
          <div key={r.label} className="flex items-center gap-3 text-xs">
            <span className="w-20 shrink-0 truncate font-mono text-muted">{r.label}</span>
            <div className="relative h-4 flex-1 bg-paper-2">
              <div className={up ? "h-full bg-success" : "h-full bg-danger"} style={{ width: `${pct}%` }} />
            </div>
            <span className={`w-20 shrink-0 text-right font-mono tabular ${up ? "text-success" : "text-danger"}`}>
              {formatMoney(r.net)} {currency}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function DistributionBars({ buckets }: { buckets: { key: string; count: number }[] }) {
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (!total) return <p className="py-6 text-sm text-muted">No eligible trades.</p>;
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <div className="flex items-end gap-1.5" style={{ height: 120 }} aria-hidden>
      {buckets.map((b) => (
        <div key={b.key} className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1">
          {b.count ? <span className="font-mono text-[10px] tabular text-ink">{b.count}</span> : null}
          <div className="w-full bg-ink" style={{ height: b.count ? Math.max(3, (b.count / max) * 90) : 0 }} />
          <span className="w-full truncate text-center font-mono text-[9px] text-muted">{b.key}</span>
        </div>
      ))}
    </div>
  );
}
