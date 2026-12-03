import type { CurvePoint } from "@/lib/journal/calc/metrics";
import { formatDateKey, formatMoney } from "./format";

/**
 * A responsive, accessible SVG line of cumulative closed-trade P&L. Pure
 * markup (no client JS) so it renders the same on every device.
 */
export function EquityCurve({ points, currency, title }: { points: CurvePoint[]; currency: string; title: string }) {
  const width = 960;
  const height = 280;
  const padX = 8;
  const padY = 24;

  if (points.length < 2) {
    return (
      <div className="flex h-56 items-center justify-center border border-rule-soft bg-paper-2/40">
        <p className="meta text-muted">Not enough closed trades yet for an equity curve.</p>
      </div>
    );
  }

  const values = points.map((p) => p.cumulative);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const range = max - min || 1;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const x = (i: number) => padX + (i / (points.length - 1)) * innerW;
  const y = (v: number) => padY + innerH - ((v - min) / range) * innerH;
  const zeroY = y(0);

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(p.cumulative).toFixed(2)}`).join(" ");
  const areaPath = `${linePath} L${x(points.length - 1).toFixed(2)},${zeroY.toFixed(2)} L${x(0).toFixed(2)},${zeroY.toFixed(2)} Z`;

  const last = points[points.length - 1];
  const positive = last.cumulative >= 0;
  const descId = `equity-desc-${currency}`;

  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-64 w-full" role="img" aria-labelledby={descId} preserveAspectRatio="none">
        <title id={descId}>{title}</title>
        <desc>
          {points.length} closed trades, running from {formatMoney(points[0].cumulative, currency)} to {formatMoney(last.cumulative, currency)}.
        </desc>
        <line x1={padX} y1={zeroY} x2={width - padX} y2={zeroY} stroke="var(--rule-soft)" strokeWidth={1} />
        <path d={areaPath} className="journal-fill-in" fill={positive ? "var(--success)" : "var(--danger)"} opacity={0.08} stroke="none" />
        <path d={linePath} pathLength={1} className="journal-draw" fill="none" stroke={positive ? "var(--success)" : "var(--danger)"} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(points.length - 1)} cy={y(last.cumulative)} r={3.5} fill={positive ? "var(--success)" : "var(--danger)"} />
      </svg>
      <figcaption className="meta mt-2 flex justify-between text-muted">
        <span>{formatDateKey(points[0].at)}</span>
        <span className="tabular text-ink">{formatMoney(last.cumulative, currency)}</span>
        <span>{formatDateKey(last.at)}</span>
      </figcaption>
      {/* Per-point data for assistive tech — the SVG only gives the start/end values and the shape in between. */}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Net</th>
            <th scope="col">Cumulative</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <td>{formatDateKey(p.at)}</td>
              <td>{formatMoney(p.net, currency)}</td>
              <td>{formatMoney(p.cumulative, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
