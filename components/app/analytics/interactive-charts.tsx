"use client";

import { useId, useRef, useState } from "react";
import { formatNumber } from "@/components/ui/format";
import { useReducedMotion } from "@/components/motion/reduced-motion";

/**
 * Monochrome Graphite SVG charts with a hover/touch crosshair and tooltip,
 * for the /analytics page. No chart library: plain SVG + a little client
 * state for the crosshair position. The stroke-draw entrance respects
 * prefers-reduced-motion (CSS `@media` below handles it with no JS branch
 * needed for the draw itself; the hook only gates the one inline style that
 * CSS can't reach). Each chart carries a visually hidden table with the same
 * numbers for assistive tech.
 */
export function InteractiveEquityCurve({
  points,
  currency,
  label = "Cumulative P&L",
}: {
  points: { at: string; net: number; cumulative: number }[];
  currency: string;
  label?: string;
}) {
  const reduced = useReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const descId = useId();

  if (points.length < 2) {
    return <p className="py-6 text-sm text-muted">Not enough trades yet ({points.length}) for an equity curve.</p>;
  }

  const width = 640;
  const height = 200;
  const pad = 12;
  const values = points.map((p) => p.cumulative);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const n = points.length;
  const x = (i: number) => (n <= 1 ? width / 2 : pad + (i / (n - 1)) * (width - pad * 2));
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const zeroY = y(0);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.cumulative).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)},${zeroY} L${x(0).toFixed(1)},${zeroY} Z`;
  const last = points[n - 1];
  const up = last.cumulative >= 0;

  function pointFromClientX(clientX: number) {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(frac * (n - 1));
  }

  const active = hover !== null ? points[hover] : null;

  return (
    <figure className="m-0">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block h-48 w-full cursor-crosshair overflow-visible"
        role="img"
        aria-labelledby={descId}
        onMouseMove={(e) => setHover(pointFromClientX(e.clientX))}
        onMouseLeave={() => setHover(null)}
        onTouchMove={(e) => setHover(pointFromClientX(e.touches[0].clientX))}
        onTouchEnd={() => setHover(null)}
      >
        <desc id={descId}>
          {label}, {currency}: {n} closed trades from {formatNumber(points[0].cumulative)} to {formatNumber(last.cumulative)}.
        </desc>
        <line x1={0} x2={width} y1={zeroY} y2={zeroY} className="stroke-graphite-200" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={area} className={up ? "fill-success" : "fill-danger"} fillOpacity={0.07} />
        <path
          d={line}
          fill="none"
          className={up ? "stroke-success" : "stroke-danger"}
          strokeWidth={1.75}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          style={
            reduced
              ? undefined
              : {
                  strokeDasharray: 2000,
                  strokeDashoffset: 2000,
                  animation: "journal-draw 900ms ease-out forwards",
                }
          }
        />
        <circle cx={x(n - 1)} cy={y(last.cumulative)} r={3.5} className={up ? "fill-success" : "fill-danger"} />
        {active ? (
          <>
            <line x1={x(hover as number)} x2={x(hover as number)} y1={pad} y2={height - pad} className="stroke-graphite-400" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <circle cx={x(hover as number)} cy={y(active.cumulative)} r={3.5} className="fill-ink" />
          </>
        ) : null}
      </svg>
      <style>{"@keyframes journal-draw { to { stroke-dashoffset: 0; } }"}</style>
      {active ? (
        <p className="meta mt-2 text-ink" aria-live="polite">
          {active.at.slice(0, 10)} · cumulative {formatNumber(active.cumulative)} {currency} · that trade {active.net >= 0 ? "+" : ""}
          {formatNumber(active.net)} {currency}
        </p>
      ) : (
        <p className="meta mt-2 text-muted">
          {formatNumber(last.cumulative)} {currency} cumulative over {n} closed trade{n === 1 ? "" : "s"}. Hover or touch the line for any point.
        </p>
      )}
      <table className="sr-only">
        <caption>
          {label}, {currency}
        </caption>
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

/** A fixed-bin histogram (R-multiple or P&L distribution) with a per-bar tooltip. */
export function InteractiveHistogram({ buckets, totalEligible, unit = "" }: { buckets: { key: string; count: number }[]; totalEligible: number; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const reduced = useReducedMotion();
  if (totalEligible < 5) {
    return <p className="py-6 text-sm text-muted">Not enough trades yet ({totalEligible}) for a distribution.</p>;
  }
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <div>
      <div className="flex items-end gap-1.5" style={{ height: 130 }}>
        {buckets.map((b, i) => {
          const hPct = b.count ? Math.max(3, (b.count / max) * 92) : 0;
          return (
            <div
              key={b.key}
              className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              tabIndex={0}
              role="img"
              aria-label={`${b.key}: ${b.count} trade${b.count === 1 ? "" : "s"}`}
            >
              {hover === i ? (
                <div className="absolute -top-7 z-10 whitespace-nowrap border border-ink bg-ink px-1.5 py-0.5 font-mono text-[10px] text-paper">
                  {b.count} trade{b.count === 1 ? "" : "s"}
                </div>
              ) : null}
              <span className="font-mono text-[10px] tabular text-ink">{b.count || ""}</span>
              <div
                className={`w-full bg-ink ${hover === i ? "bg-accent" : ""}`}
                style={{ height: hPct, transition: reduced ? undefined : "height 500ms ease-out" }}
              />
              <span className="w-full truncate text-center font-mono text-[9px] text-muted">
                {b.key}
                {unit}
              </span>
            </div>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>Distribution, {totalEligible} eligible trades</caption>
        <tbody>
          {buckets.map((b) => (
            <tr key={b.key}>
              <td>{b.key}</td>
              <td>{b.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
