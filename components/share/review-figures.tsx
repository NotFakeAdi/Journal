import type { ReactNode } from "react";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatMoney, formatNumber, formatPercent, formatR } from "@/components/journal/format";
import { formatAmounts } from "@/components/reviews/format";
import { RBars } from "@/components/reviews/r-bars";
import type { SharedBreakdownRow, SharedRankedRow, SharedReviewReport, SharedReviewTradeRef } from "@/lib/share/types";

/**
 * The computed half of a shared review, block by block. Each block appears
 * only when the projection included it (lib/share/permissions.ts
 * REVIEW_BLOCK_PERMISSION); money and R columns only with "P&L and R".
 * No links anywhere.
 */
export function SharedReviewFigures({ report }: { report: SharedReviewReport }) {
  if (report.status === "future") {
    return <p className="text-sm text-muted">This period has not started, so there is nothing to report yet.</p>;
  }
  const o = report.overall;
  const m = report.money;
  const money = !!m;
  const noTrades = o ? o.trades === 0 : m ? m.pnl.length === 0 : false;

  return (
    <div className="space-y-10">
      {noTrades ? (
        <p className="border border-rule-soft px-4 py-3 text-sm text-ink-2">
          No closed trades {report.status === "provisional" ? "so far in this period" : "in this period"}. Open and cancelled trades never count.
        </p>
      ) : null}

      {o || m ? (
        <Block title="Overall">
          <StatGrid
            stats={[
              ...(o
                ? [
                    { label: "Trades", value: o.trades, sub: `${o.wins} W · ${o.losses} L · ${o.breakevens} BE` },
                    { label: "Win rate", value: formatPercent(o.winRate), sub: "wins ÷ (wins + losses)" },
                  ]
                : []),
              ...(m
                ? [
                    { label: "Total R", value: formatR(m.totalR), sub: o ? `${o.rTrades} of ${o.trades} trades with R` : undefined },
                    { label: "Average R", value: formatR(m.averageR), sub: "per trade with R" },
                    { label: "Expectancy", value: perCurrency(m.expectancy.map((x) => ({ currency: x.currency, text: formatMoney(x.value, x.currency) }))), sub: "net ÷ trades, per currency" },
                    { label: "Profit factor", value: perCurrency(m.profitFactor.map((x) => ({ currency: x.currency, text: x.value === null ? "—" : formatNumber(x.value) }))), sub: "— when there are no losses" },
                  ]
                : []),
              ...(o ? [{ label: "Trading days", value: o.tradingDays }] : []),
              ...(m
                ? [
                    { label: "Net P&L", value: perCurrency(m.pnl.map((x) => ({ currency: x.currency, text: formatMoney(x.net, x.currency) }))), sub: "per currency, never mixed" },
                    {
                      label: "Max drawdown (closed-trade)",
                      value: perCurrency(m.closedTradeDrawdown.map((x) => ({ currency: x.currency, text: formatMoney(x.amount, x.currency, false) }))),
                      sub: "fall of cumulative closed-trade net",
                    },
                  ]
                : []),
            ]}
          />
          {m && report.scope === "combined" && m.pnl.length ? (
            m.converted ? (
              <p className="meta mt-3 normal-case tracking-normal text-ink-2">
                Combined total {formatMoney(m.converted.total, m.converted.currency)}. {m.converted.method}{" "}
                {m.converted.parts
                  .filter((x) => x.currency !== m.converted?.currency)
                  .map((x) => `${x.currency} → ${m.converted?.currency} at ${formatNumber(x.rate, 6)}${x.asOf ? ` (${x.asOf})` : ""}`)
                  .join("; ")}
              </p>
            ) : m.conversionMissing.length ? (
              <p className="meta mt-3 normal-case tracking-normal text-muted">
                No combined total: there is no manual rate for {m.conversionMissing.join(", ")}. Totals are listed per currency.
              </p>
            ) : null
          ) : null}
        </Block>
      ) : null}

      {report.rChart && !noTrades ? (
        <Block title={report.kind === "monthly" ? "R per week" : "R per trading day"}>
          <RBars
            title={report.kind === "monthly" ? "R per week" : "R per trading day"}
            rows={report.rChart.map((d) => ({ label: report.kind === "monthly" ? d.label : formatDateKey(d.label).slice(0, 6), r: d.r }))}
          />
        </Block>
      ) : null}

      {report.performance && !noTrades ? (
        <Block title="Trade performance" note={`Ranked by ${report.rankedBy}.`}>
          <dl className="grid gap-px bg-rule-soft sm:grid-cols-2">
            <Pair label="Best trade" value={<TradeRef trade={report.performance.bestTrade} />} />
            <Pair label="Worst trade" value={<TradeRef trade={report.performance.worstTrade} />} />
            <Pair label="Best instrument" value={<Ranked row={report.performance.bestInstrument} />} />
            {m ? <Pair label="Average winning / losing R" value={`${formatR(m.averageWinR)} / ${formatR(m.averageLossR)}`} /> : null}
          </dl>
          <div className="mt-6">
            <BreakdownTable caption="Long vs short" first="Direction" rows={[report.performance.long, report.performance.short].filter((x): x is SharedBreakdownRow => x !== null)} money={money} />
          </div>
        </Block>
      ) : null}

      {report.execution && !noTrades ? (
        <Block title={report.kind === "monthly" ? "Execution quality" : "Execution"}>
          <StatGrid
            stats={[
              { label: "Rule compliance", value: formatPercent(report.execution.ruleCompliance.rate), sub: `${report.execution.ruleCompliance.followed} of ${report.execution.ruleCompliance.recorded} recorded` },
              {
                label: "Plan followed",
                value: formatPercent(report.execution.plan.rate),
                sub: `yes ${report.execution.plan.yes} · partial ${report.execution.plan.partial} · no ${report.execution.plan.no}${report.execution.plan.unrecorded ? ` · not recorded ${report.execution.plan.unrecorded}` : ""}`,
              },
              {
                label: "Avg execution rating",
                value: report.execution.executionRating.average === null ? "—" : `${formatNumber(report.execution.executionRating.average)} / 5`,
                sub: `${report.execution.executionRating.rated} rated`,
              },
              {
                label: "Avg discipline rating",
                value: report.execution.disciplineRating.average === null ? "—" : `${formatNumber(report.execution.disciplineRating.average)} / 5`,
                sub: `${report.execution.disciplineRating.rated} rated`,
              },
            ]}
          />
        </Block>
      ) : null}

      {report.mistakes && !noTrades ? (
        <Block title="Mistakes">
          <p className="meta mb-4 normal-case tracking-normal text-ink-2">
            {report.mistakes.tradesWithMistakes} {report.mistakes.tradesWithMistakes === 1 ? "trade" : "trades"} with a mistake tag
          </p>
          <div className="grid gap-8 lg:grid-cols-2">
            <div>
              <h4 className="label mb-3 text-ink">{report.kind === "monthly" ? "Mistake frequency" : "Most common mistakes"}</h4>
              {report.mistakes.mistakes.length ? <CountList rows={report.mistakes.mistakes} /> : <p className="text-sm text-muted">No mistake tags on these trades.</p>}
            </div>
            <div>
              <h4 className="label mb-3 text-ink">Recurring mistakes</h4>
              {report.mistakes.recurring.length ? (
                <ul className="divide-y divide-rule-soft border-y border-rule-soft text-sm">
                  {report.mistakes.recurring.map((x) => (
                    <li key={x.key} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                      <span className="text-ink">{x.key}</span>
                      <span className="meta normal-case tracking-normal text-muted">
                        {[
                          x.reasons.includes("repeated") ? `${x.count} trades` : null,
                          x.reasons.includes("consecutive_weeks") ? `consecutive weeks from ${x.weeks.map((w) => formatDateKey(w)).join(", ")}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">None: no mistake appears in two or more trades or in consecutive weeks.</p>
              )}
            </div>
          </div>
          {report.mistakes.byWeek && report.mistakes.byWeek.rows.length ? (
            <div className="mt-6 overflow-x-auto">
              <table className="w-full min-w-[30rem] border-collapse text-left text-sm">
                <caption className="sr-only">Mistakes by week</caption>
                <thead>
                  <tr className="border-b border-ink">
                    <Th>Mistake</Th>
                    {report.mistakes.byWeek.weeks.map((w) => (
                      <Th key={w} right>
                        W{w}
                      </Th>
                    ))}
                    <Th right>Total</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.mistakes.byWeek.rows.map((row) => (
                    <tr key={row.key} className="border-b border-rule-soft">
                      <td className="py-2 pr-4">{row.key}</td>
                      {row.perWeek.map((n, i) => (
                        <Td key={i}>{n || "·"}</Td>
                      ))}
                      <Td strong>{row.total}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Block>
      ) : null}

      {report.sessions ? (
        <Block title={report.kind === "monthly" ? "Session performance" : "Sessions"} note={report.sessions.forexOnly ? "Forex trades only; crypto trades have no session." : "Forex sessions by entry time."}>
          <BreakdownTable caption="Sessions" first="Session" rows={report.sessions.rows} money={money} />
        </Block>
      ) : null}

      {report.setups && !noTrades ? (
        <Block title={report.kind === "monthly" ? "Strategy performance" : "Setups and strategies"} note={`Ranked by ${report.rankedBy}.`}>
          <dl className="mb-6 grid gap-px bg-rule-soft sm:grid-cols-2">
            <Pair
              label="Best setup"
              value={<Ranked row={report.setups.bestSetup} />}
              sub={`Setups and strategies with at least ${report.setups.setupMinSample} trade${report.setups.setupMinSample === 1 ? "" : "s"}`}
            />
            <Pair label="Worst setup" value={<Ranked row={report.setups.worstSetup} />} />
          </dl>
          {report.setups.rows.length ? (
            <BreakdownTable caption="Setups and strategies" first="Setup / strategy" rows={report.setups.rows} money={money} />
          ) : (
            <p className="text-sm text-muted">No setups or strategies on these trades.</p>
          )}
        </Block>
      ) : null}

      {report.instruments && report.instruments.length > 1 ? (
        <Block title="Instruments">
          <BreakdownTable caption="Instruments" first="Instrument" rows={report.instruments} money={money} />
        </Block>
      ) : null}

      {report.weeks ? (
        <Block title="Week by week" note="Monday–Sunday weeks, clipped to the month.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] border-collapse text-left text-sm">
              <caption className="sr-only">Week by week</caption>
              <thead>
                <tr className="border-b border-ink">
                  <Th>Week</Th>
                  <Th right>Trades</Th>
                  <Th right>W / L / BE</Th>
                  {money ? <Th right>R</Th> : null}
                  {money ? <Th right>Net P&amp;L</Th> : null}
                </tr>
              </thead>
              <tbody>
                {report.weeks.rows.map((w) => (
                  <tr key={w.index} className="border-b border-rule-soft">
                    <td className="py-2 pr-4">
                      {w.label}
                      {w.status === "provisional" ? <span className="meta ml-2 normal-case tracking-normal">to date</span> : null}
                      {w.status === "future" ? <span className="meta ml-2 normal-case tracking-normal">not started</span> : null}
                    </td>
                    <Td>{w.trades}</Td>
                    <Td>{w.trades ? `${w.wins} / ${w.losses} / ${w.breakevens}` : "—"}</Td>
                    {money ? <Td strong={!!w.r && w.r < 0}>{formatR(w.r)}</Td> : null}
                    {money ? <Td>{formatAmounts(w.net ?? [])}</Td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.weeks.best !== undefined ? (
            <p className="meta mt-3 normal-case tracking-normal text-ink-2">
              Best week: {report.weeks.best ?? "—"} · Worst week: {report.weeks.worst ?? "—"}
            </p>
          ) : null}
          {report.weeks.trend?.length ? (
            <p className="meta mt-2 normal-case tracking-normal text-ink-2">
              Trend (R per week, running total):{" "}
              {report.weeks.trend.map((t, i) => (
                <span key={i} className="tabular">
                  {i ? " → " : ""}W{i + 1} {formatR(t.r)} ({formatR(t.cumulativeR)})
                </span>
              ))}
            </p>
          ) : null}
        </Block>
      ) : null}
    </div>
  );
}

/* --------------------------------- Parts --------------------------------- */

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border-t border-rule pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="label text-ink">{title}</h3>
        {note ? <p className="meta normal-case tracking-normal text-muted">{note}</p> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function perCurrency(items: { currency: string; text: string }[]): ReactNode {
  if (!items.length) return "—";
  if (items.length === 1) return items[0].text;
  return (
    <span className="block space-y-0.5 text-base">
      {items.map((x) => (
        <span key={x.currency} className="block">
          {x.text} <span className="text-muted">{x.currency}</span>
        </span>
      ))}
    </span>
  );
}

function Pair({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="bg-paper p-4">
      <dt className="label text-muted">{label}</dt>
      <dd className="mt-2 text-sm text-ink">{value}</dd>
      {sub ? <dd className="meta mt-1 normal-case tracking-normal text-muted">{sub}</dd> : null}
    </div>
  );
}

function TradeRef({ trade }: { trade: SharedReviewTradeRef | null }) {
  if (!trade) return <span className="text-muted">—</span>;
  return (
    <span>
      {trade.instrument} · {formatDateKey(trade.tradeDate)}
      {trade.r !== undefined ? (
        <>
          {" · "}
          <span className="tabular">{formatR(trade.r)}</span>
        </>
      ) : null}
      {trade.net !== undefined && trade.currency ? (
        <>
          {" · "}
          <span className="tabular">{formatMoney(trade.net, trade.currency)}</span>
        </>
      ) : null}
    </span>
  );
}

function Ranked({ row }: { row: SharedRankedRow | null }) {
  if (!row) return <span className="text-muted">—</span>;
  return (
    <span>
      {row.label}
      {row.totalR !== undefined ? (
        <>
          {" · "}
          <span className="tabular">{formatR(row.totalR)}</span>
        </>
      ) : null}
      {row.net ? (
        <>
          {" · "}
          <span className="tabular">{formatAmounts(row.net)}</span>
        </>
      ) : null}{" "}
      <span className="text-muted">
        ({row.trades} trade{row.trades === 1 ? "" : "s"})
      </span>
    </span>
  );
}

function CountList({ rows }: { rows: { key: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="text-ink">{r.key}</span>
            <span className="meta tabular normal-case tracking-normal">
              {r.count} trade{r.count === 1 ? "" : "s"}
            </span>
          </div>
          <div className="h-1.5 w-full bg-paper-2">
            <div className="h-1.5 bg-ink-2" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function BreakdownTable({ caption, first, rows, money }: { caption: string; first: string; rows: SharedBreakdownRow[]; money: boolean }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-ink">
            <Th>{first}</Th>
            <Th right>Trades</Th>
            <Th right>W / L / BE</Th>
            <Th right>Win rate</Th>
            {money ? <Th right>Total R</Th> : null}
            {money ? <Th right>Net P&amp;L</Th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-b border-rule-soft ${r.trades ? "" : "text-muted"}`}>
              <td className="py-2 pr-4">{r.label}</td>
              <Td>{r.trades}</Td>
              <Td>{r.trades ? `${r.wins} / ${r.losses} / ${r.breakevens}` : "—"}</Td>
              <Td>{formatPercent(r.winRate)}</Td>
              {money ? <Td strong={r.totalR !== null && r.totalR !== undefined && r.totalR < 0}>{formatR(r.totalR)}</Td> : null}
              {money ? <Td>{formatAmounts(r.net ?? [])}</Td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children, right }: { children: ReactNode; right?: boolean }) {
  return (
    <th scope="col" className={`label py-2 font-semibold ${right ? "pl-4 text-right" : "pr-4"}`}>
      {children}
    </th>
  );
}

function Td({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return <td className={`tabular py-2 pl-4 text-right ${strong ? "font-semibold" : ""}`}>{children}</td>;
}
