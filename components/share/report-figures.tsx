import type { ReactNode } from "react";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatHoldTime, formatMoney, formatNumber, formatPercent, formatR, pnlClass, titleCase } from "@/components/journal/format";
import { SESSION_LABELS, type ForexSession } from "@/lib/journal/constants";
import type { SharedPeriodReport, SharedRanked, SharedTradeRef } from "@/lib/share/types";

/**
 * Read-only figures for a shared report, built from the projected
 * PeriodReport (only the granted parts). Money is shown per currency and never combined; R figures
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

function rankedValue(r: SharedRanked | undefined, currency: string | null | undefined, useR: boolean): ReactNode {
  if (!r) return "—";
  const figure = r.r !== undefined && useR && r.r !== null ? formatR(r.r) : r.net !== undefined && currency ? formatMoney(r.net, currency) : null;
  return (
    <span>
      <span className="text-ink">{r.key}</span>
      <span className="text-muted">
        {figure ? ` · ${figure}` : null} · {r.trades} {r.trades === 1 ? "trade" : "trades"}
      </span>
    </span>
  );
}

function tradeRefValue(t: SharedTradeRef | null | undefined, useR: boolean): ReactNode {
  if (!t) return "—";
  const figure =
    t.net === undefined ? null : useR && t.r !== null && t.r !== undefined ? formatR(t.r) : t.currency ? formatMoney(t.net, t.currency) : null;
  return (
    <>
      {t.instrument} · {formatDateKey(t.tradeDate)}
      {figure ? (
        <>
          {" · "}
          <Signed value={t.net}>{figure}</Signed>
        </>
      ) : null}
    </>
  );
}

/** Figures of a shared report. Only the parts the share grants are in `report`; the rest is not rendered. */
export function ReportFigures({ report }: { report: SharedPeriodReport }) {
  const stats = report.trades !== undefined;
  const money = report.byCurrency !== undefined;
  const empty = stats ? report.trades === 0 : money ? report.byCurrency!.length === 0 : false;
  if (empty) {
    return (
      <div className="mt-10 border border-dashed border-rule-soft px-6 py-12 text-center">
        <p className="headline text-xl">No closed trades in this period.</p>
        <p className="mt-2 text-sm text-muted">
          {formatDateKey(report.from)} to {formatDateKey(report.to)}
        </p>
      </div>
    );
  }

  const useR = report.rankedBy === "R";
  const main = report.mainCurrency;
  const overview = [
    ...(stats ? [{ label: "Trades", value: formatNumber(report.trades!, 0), sub: `${report.wins} W · ${report.losses} L · ${report.breakevens} BE` }] : []),
    ...(stats ? [{ label: "Win rate", value: formatPercent(report.winRate ?? null) }] : []),
    ...(money ? [{ label: "Net R", value: <Signed value={report.netR}>{formatR(report.netR ?? null)}</Signed> }] : []),
    ...(money ? [{ label: "Average R", value: <Signed value={report.averageR}>{formatR(report.averageR ?? null)}</Signed> }] : []),
    ...(stats ? [{ label: "Trading days", value: formatNumber(report.tradingDays!, 0) }] : []),
    ...(stats ? [{ label: "Rules followed", value: formatPercent(report.ruleCompliance ?? null) }] : []),
  ];

  return (
    <>
      {overview.length ? (
        <GuestSection
          title="Overview"
          description={stats && money && report.rTrades! < report.trades! ? `R figures cover the ${report.rTrades} of ${report.trades} trades that have an initial risk.` : undefined}
        >
          <StatGrid stats={overview} />
        </GuestSection>
      ) : null}

      {(report.byCurrency ?? []).map(({ currency, summary }) => (
        <GuestSection key={currency} title={`Money · ${currency}`} description={report.byCurrency!.length > 1 ? "Each currency is shown on its own; amounts are never converted or added together." : undefined}>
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

      {stats ? (
        <GuestSection title="Highlights" description={report.rankedBy ? `Ranked by ${report.rankedBy}.` : undefined}>
          <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            <Highlight label="Best trade">{tradeRefValue(report.bestTrade, useR)}</Highlight>
            <Highlight label="Worst trade">{tradeRefValue(report.worstTrade, useR)}</Highlight>
            <Highlight label="Best setup">{rankedValue(report.bestSetup, main, useR)}</Highlight>
            <Highlight label="Weakest setup">{rankedValue(report.worstSetup, main, useR)}</Highlight>
            <Highlight label="Best instrument">{rankedValue(report.bestInstrument, main, useR)}</Highlight>
            <Highlight label="Most common mistake">
              {report.mostCommonMistake ? `${report.mostCommonMistake.key} · ${report.mostCommonMistake.count}×` : "—"}
            </Highlight>
          </dl>
        </GuestSection>
      ) : null}

      {report.groups?.length ? (
        <GuestSection title={main ? `Breakdown · ${main}` : "Breakdown"}>
          <table className="w-full text-sm">
            <thead>
              <tr className="label text-left text-muted">
                <th scope="col" className="pb-2 font-semibold">Group</th>
                <th scope="col" className="pb-2 text-right font-semibold">Trades</th>
                <th scope="col" className="pb-2 text-right font-semibold">Win rate</th>
                {money && main ? <th scope="col" className="pb-2 text-right font-semibold">Net</th> : null}
                {money ? <th scope="col" className="hidden pb-2 text-right font-semibold sm:table-cell">R</th> : null}
              </tr>
            </thead>
            <tbody className="tabular">
              {report.groups.map((row) => (
                <tr key={row.key} className="border-t border-rule-soft">
                  <td className="py-2 text-ink">{row.key === "Long" || row.key === "Short" ? row.key : (SESSION_LABELS[row.key as ForexSession] ?? titleCase(row.key || "No session"))}</td>
                  <td className="py-2 text-right font-mono text-ink-2">{row.trades}</td>
                  <td className="py-2 text-right font-mono text-ink-2">{formatPercent(row.winRate)}</td>
                  {money && main ? (
                    <td className="py-2 text-right font-mono">
                      <Signed value={row.net}>{formatMoney(row.net ?? null, main)}</Signed>
                    </td>
                  ) : null}
                  {money ? <td className="hidden py-2 text-right font-mono text-ink-2 sm:table-cell">{formatR(row.totalR ?? null)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
          {report.averageHoldMs ? <p className="meta mt-3 normal-case tracking-normal text-muted">Average hold {formatHoldTime(report.averageHoldMs)}</p> : null}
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
