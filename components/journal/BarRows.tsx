import type { GroupRow } from "@/lib/journal/calc/metrics";
import { formatMoney, formatPercent, pnlClass } from "./format";

/**
 * Horizontal bars for a breakdown (sessions, instruments, setups…), bar
 * length scaled to the largest |net| in the set. `labelOf` maps a raw key
 * (e.g. "london") to its display label.
 */
export function BarRows({ rows, currency, labelOf }: { rows: GroupRow[]; currency: string; labelOf?: (key: string) => string }) {
  if (!rows.length) return <p className="meta text-muted">No published trades yet.</p>;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.summary.net)));
  return (
    <ul className="space-y-3">
      {rows.map((r) => {
        const pct = Math.min(100, (Math.abs(r.summary.net) / max) * 100);
        const positive = r.summary.net >= 0;
        return (
          <li key={r.key}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="voice-title text-sm text-ink">{labelOf ? labelOf(r.key) : r.key}</span>
              <span className={`meta tabular normal-case tracking-normal ${pnlClass(r.summary.net)}`}>
                {formatMoney(r.summary.net, currency)} <span className="text-muted">· {r.summary.trades} trades · {formatPercent(r.summary.winRate)} win</span>
              </span>
            </div>
            <div className="h-1.5 w-full bg-paper-2">
              <div className={`h-1.5 ${positive ? "bg-success" : "bg-danger"}`} style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A simple frequency bar list (holding-time buckets, R-distribution…), no money. */
export function CountBarRows({ rows }: { rows: { key: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="voice-title text-sm text-ink">{r.key}</span>
            <span className="meta tabular normal-case tracking-normal text-muted">{r.count}</span>
          </div>
          <div className="h-1.5 w-full bg-paper-2">
            <div className="h-1.5 bg-accent" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
