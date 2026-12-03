import type { ReactNode } from "react";
import { CountUp } from "@/components/motion";
import { formatMoney, formatNumber } from "@/components/ui/format";
import type { GroupRow, Summary } from "@/lib/journal/calc/metrics";

/** Shared read-only display blocks for the trading-journal analytics/dashboard/review pages. */

/** A count that animates to its exact value once on mount and never replays on a same-value refresh (see components/motion/count-up.tsx). */
function countMoney(value: number, currency: string) {
  return <CountUp value={value} format={(n) => `${formatMoney(n)} ${currency}`} />;
}
function countPercent(value: number | null) {
  // `value` is already rounded to 2dp upstream (lib/journal/calc/metrics.ts); rounding the
  // animated frames the same way means the completion frame prints identically to before.
  return value === null ? "—" : <CountUp value={value} format={(n) => `${Math.round(n * 100) / 100}%`} />;
}

export function CoreStatsGrid({ summary, currency }: { summary: Summary; currency: string }) {
  const tiles: { label: string; value: ReactNode }[] = [
    { label: "Trades", value: <CountUp value={summary.trades} format={formatNumber} /> },
    { label: "Net P&L", value: countMoney(summary.net, currency) },
    { label: "Gross profit", value: countMoney(summary.grossProfit, currency) },
    { label: "Gross loss", value: countMoney(summary.grossLoss, currency) },
    { label: "Win rate", value: countPercent(summary.winRate) },
    { label: "Loss rate", value: countPercent(summary.lossRate) },
    { label: "Breakeven rate", value: summary.breakevenRate === null ? "—" : `${summary.breakevenRate}%` },
    { label: "Profit factor", value: summary.profitFactor === null ? "—" : String(summary.profitFactor) },
    { label: "Expectancy", value: summary.expectancy === null ? "—" : `${summary.expectancy} ${currency}` },
    { label: "Average win", value: summary.averageWin === null ? "—" : `${summary.averageWin} ${currency}` },
    { label: "Average loss", value: summary.averageLoss === null ? "—" : `${summary.averageLoss} ${currency}` },
    { label: "Largest win", value: summary.largestWin === null ? "—" : `${summary.largestWin} ${currency}` },
    { label: "Largest loss", value: summary.largestLoss === null ? "—" : `${summary.largestLoss} ${currency}` },
    { label: "Average R", value: summary.averageR === null ? "—" : `${summary.averageR}R` },
    { label: "Total R", value: summary.totalR === null ? "—" : `${summary.totalR}R` },
    { label: "Average risk %", value: summary.averageRiskPct === null ? "—" : `${summary.averageRiskPct}%` },
    { label: "Max win streak", value: formatNumber(summary.maxWinStreak) },
    { label: "Max loss streak", value: formatNumber(summary.maxLossStreak) },
    {
      label: "Current streak",
      value: summary.currentStreak.type === "none" ? "—" : `${summary.currentStreak.count} ${summary.currentStreak.type === "win" ? "win" : "loss"}${summary.currentStreak.count === 1 ? "" : "es"}`,
    },
    { label: "Max drawdown (closed-trade)", value: `${formatMoney(summary.maxDrawdown)} ${currency}` },
    { label: "Commission", value: `${formatMoney(summary.commission)} ${currency}` },
    { label: "Financing", value: `${formatMoney(summary.financing)} ${currency}` },
  ];
  return (
    <div className="overflow-hidden border-y border-ink">
      <dl className="-ml-px -mt-px grid grid-cols-2 sm:grid-cols-4 [&>div]:border-l [&>div]:border-t [&>div]:border-rule-soft">
        {tiles.map((t) => (
          <div key={t.label} className="px-3 py-3">
            <dt className="meta">{t.label}</dt>
            <dd className="mt-1 font-mono text-sm tabular text-ink">{t.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function GroupTable({ rows, keyLabel, currency }: { rows: GroupRow[]; keyLabel: string; currency: string }) {
  if (!rows.length) return <p className="py-4 text-sm text-muted">No data.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-ink">
            <th scope="col" className="label py-2 pr-4 font-semibold">
              {keyLabel}
            </th>
            <th scope="col" className="label py-2 pr-4 text-right font-semibold">
              Trades
            </th>
            <th scope="col" className="label py-2 pr-4 text-right font-semibold">
              Net
            </th>
            <th scope="col" className="label py-2 pr-4 text-right font-semibold">
              Win rate
            </th>
            <th scope="col" className="label py-2 pr-4 text-right font-semibold">
              PF
            </th>
            <th scope="col" className="label py-2 text-right font-semibold">
              Avg R
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-rule-soft">
              <th scope="row" className="py-2 pr-4 font-normal text-ink">
                {r.key}
              </th>
              <td className="py-2 pr-4 text-right font-mono tabular">{r.summary.trades}</td>
              <td className={`py-2 pr-4 text-right font-mono tabular ${r.summary.net >= 0 ? "text-success" : "text-danger"}`}>
                {formatMoney(r.summary.net)} {currency}
              </td>
              <td className="py-2 pr-4 text-right font-mono tabular">{r.summary.winRate === null ? "—" : `${r.summary.winRate}%`}</td>
              <td className="py-2 pr-4 text-right font-mono tabular">{r.summary.profitFactor ?? "—"}</td>
              <td className="py-2 text-right font-mono tabular">{r.summary.averageR ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LongShortBlock({ long, short, currency }: { long: Summary | null; short: Summary | null; currency: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {[
        { label: "Long", summary: long },
        { label: "Short", summary: short },
      ].map(({ label, summary }) => (
        <div key={label} className="border border-rule-soft p-4">
          <p className="label">{label}</p>
          {summary ? (
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="meta">Trades</dt>
                <dd className="font-mono tabular">{summary.trades}</dd>
              </div>
              <div>
                <dt className="meta">Net</dt>
                <dd className={`font-mono tabular ${summary.net >= 0 ? "text-success" : "text-danger"}`}>
                  {formatMoney(summary.net)} {currency}
                </dd>
              </div>
              <div>
                <dt className="meta">Win rate</dt>
                <dd className="font-mono tabular">{summary.winRate === null ? "—" : `${summary.winRate}%`}</dd>
              </div>
              <div>
                <dt className="meta">Avg R</dt>
                <dd className="font-mono tabular">{summary.averageR ?? "—"}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-sm text-muted">No {label.toLowerCase()} trades.</p>
          )}
        </div>
      ))}
    </div>
  );
}
