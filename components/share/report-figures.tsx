import type { ReactNode } from "react";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatHoldTime, formatMoney, formatNumber, formatPercent, formatR, pnlClass, titleCase } from "@/components/journal/format";
import { SESSION_LABELS, type ForexSession } from "@/lib/journal/constants";
import type { SharedPeriodReport, SharedRanked } from "@/lib/share/types";

/**
 * Read-only figures for a shared report or review, built from a sanitised
 * PeriodReport. Money is shown per currency and never combined; R figures
 * span every currency (R is currency-free). No links anywhere.
 */

export function GuestSection({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="label border-b border-ink pb-3 text-ink">{title}</h2>
      {description ? <p className="mt-2 text-[0.8125rem] text-muted">{description}</p> : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Signed({ value, children }: { value: number | null | undefined; children: ReactNode }) {
  return <span className={pnlClass(value) + (value && value !== 0 ? " font-medium" : "")}>{children}</span>;
}

function rankedValue(r: SharedRanked, currency: string | null, useR: boolean): ReactNode {
  if (!r) return "—";
  return (
    <span>
      <span className="text-ink">{r.key}</span>
      <span className="text-muted">
        {" · "}
        {useR && r.r !== null ? formatR(r.r) : currency ? formatMoney(r.net, currency) : "—"} · {r.trades} {r.trades === 1 ? "trade" : "trades"}
      </span>
    </span>
  );
}

export function ReportFigures({ report }: { report: SharedPeriodReport }) {
  if (report.trades === 0) {
    return (
      <div className="mt-10 border border-dashed border-rule-soft px-6 py-12 text-center">
        <p className="headline text-xl">No closed trades in this period.</p>
        <p className="mt-2 text-sm text-muted">
          {formatDateKey(report.from)} to {formatDateKey(report.to)}
        </p>
      </div>
    );
  }

  const useR = report.rTrades === report.trades && report.trades > 0;
  const main = report.mainCurrency;

  return (
    <>
      <GuestSection title="Overview" description={report.rTrades < report.trades ? `R figures cover the ${report.rTrades} of ${report.trades} trades that have an initial risk.` : undefined}>
        <StatGrid
          stats={[
            { label: "Trades", value: formatNumber(report.trades, 0), sub: `${report.wins} W · ${report.losses} L · ${report.breakevens} BE` },
            { label: "Win rate", value: formatPercent(report.winRate) },
            { label: "Net R", value: <Signed value={report.netR}>{formatR(report.netR)}</Signed> },
            { label: "Average R", value: <Signed value={report.averageR}>{formatR(report.averageR)}</Signed> },
            { label: "Trading days", value: formatNumber(report.tradingDays, 0) },
            { label: "Rules followed", value: formatPercent(report.ruleCompliance) },
          ]}
        />
      </GuestSection>

      {report.byCurrency.map(({ currency, summary }) => (
        <GuestSection key={currency} title={`Money · ${currency}`} description={report.byCurrency.length > 1 ? "Each currency is shown on its own; amounts are never converted or added together." : undefined}>
          <StatGrid
            stats={[
              { label: "Net P&L", value: <Signed value={summary.net}>{formatMoney(summary.net, currency)}</Signed>, sub: `${summary.trades} ${summary.trades === 1 ? "trade" : "trades"}` },
              { label: "Profit factor", value: summary.profitFactor === null ? "—" : formatNumber(summary.profitFactor, 2) },
              { label: "Expectancy", value: <Signed value={summary.expectancy}>{formatMoney(summary.expectancy, currency)}</Signed> },
              { label: "Average win", value: formatMoney(summary.averageWin, currency) },
              { label: "Average loss", value: formatMoney(summary.averageLoss, currency) },
              { label: "Closed-trade drawdown", value: formatMoney(summary.maxDrawdown ? -summary.maxDrawdown : 0, currency, false) },
            ]}
          />
        </GuestSection>
      ))}

      <GuestSection title="Highlights" description={useR ? "Ranked by R." : main ? `Ranked by P&L in ${main}, the period's main currency.` : undefined}>
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          <Highlight label="Best trade">
            {report.bestTrade ? (
              <>
                {report.bestTrade.instrument} · {formatDateKey(report.bestTrade.tradeDate)} ·{" "}
                <Signed value={report.bestTrade.net}>{useR && report.bestTrade.r !== null ? formatR(report.bestTrade.r) : formatMoney(report.bestTrade.net, report.bestTrade.currency)}</Signed>
              </>
            ) : (
              "—"
            )}
          </Highlight>
          <Highlight label="Worst trade">
            {report.worstTrade ? (
              <>
                {report.worstTrade.instrument} · {formatDateKey(report.worstTrade.tradeDate)} ·{" "}
                <Signed value={report.worstTrade.net}>{useR && report.worstTrade.r !== null ? formatR(report.worstTrade.r) : formatMoney(report.worstTrade.net, report.worstTrade.currency)}</Signed>
              </>
            ) : (
              "—"
            )}
          </Highlight>
          <Highlight label="Best setup">{rankedValue(report.bestSetup, main, useR)}</Highlight>
          <Highlight label="Weakest setup">{rankedValue(report.worstSetup, main, useR)}</Highlight>
          <Highlight label="Best instrument">{rankedValue(report.bestInstrument, main, useR)}</Highlight>
          <Highlight label="Most common mistake">
            {report.mostCommonMistake ? `${report.mostCommonMistake.key} · ${report.mostCommonMistake.count}×` : "—"}
          </Highlight>
        </dl>
      </GuestSection>

      {main && (report.long || report.short || report.sessions.length) ? (
        <GuestSection title={`Breakdown · ${main}`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="label text-left text-muted">
                <th className="pb-2 font-semibold">Group</th>
                <th className="pb-2 text-right font-semibold">Trades</th>
                <th className="pb-2 text-right font-semibold">Win rate</th>
                <th className="pb-2 text-right font-semibold">Net</th>
                <th className="hidden pb-2 text-right font-semibold sm:table-cell">R</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {[
                ...(report.long ? [{ key: "Long", summary: report.long }] : []),
                ...(report.short ? [{ key: "Short", summary: report.short }] : []),
                ...report.sessions.map((s) => ({ key: SESSION_LABELS[s.key as ForexSession] ?? titleCase(s.key || "No session"), summary: s.summary })),
              ].map((row) => (
                <tr key={row.key} className="border-t border-rule-soft">
                  <td className="py-2 text-ink">{row.key}</td>
                  <td className="py-2 text-right font-mono text-ink-2">{row.summary.trades}</td>
                  <td className="py-2 text-right font-mono text-ink-2">{formatPercent(row.summary.winRate)}</td>
                  <td className="py-2 text-right font-mono">
                    <Signed value={row.summary.net}>{formatMoney(row.summary.net, main)}</Signed>
                  </td>
                  <td className="hidden py-2 text-right font-mono text-ink-2 sm:table-cell">{formatR(row.summary.totalR)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.byCurrency.find((c) => c.currency === main)?.summary.averageHoldMs ? (
            <p className="meta mt-3 normal-case tracking-normal text-muted">
              Average hold {formatHoldTime(report.byCurrency.find((c) => c.currency === main)?.summary.averageHoldMs)}
            </p>
          ) : null}
        </GuestSection>
      ) : null}
    </>
  );
}

function Highlight({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-t border-rule-soft pt-3">
      <dt className="label text-muted">{label}</dt>
      <dd className="mt-1.5 text-sm text-ink-2">{children}</dd>
    </div>
  );
}
