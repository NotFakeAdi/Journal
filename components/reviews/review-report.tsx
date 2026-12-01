import Link from "next/link";
import type { ReactNode } from "react";
import { formatDateKey, formatMoney, formatNumber, formatPercent, formatR } from "@/components/journal/format";
import { StatGrid } from "@/components/journal/StatGrid";
import type { BreakdownRow, RankedRow, ReviewReport, TradeRef } from "@/lib/journal/reports";
import { formatAmounts } from "./format";
import { RBars } from "./r-bars";

/**
 * The computed, read-only half of a review. Every figure comes from
 * `reviewReport` (lib/journal/reports.ts); nothing here is typed in.
 * Server-safe: used on the review page and its print view.
 */
export function ReviewReportView({ report, print = false }: { report: ReviewReport; print?: boolean }) {
  const o = report.overall;
  const p = report.performance;
  const e = report.execution;
  const rankedBy = report.basis.by === "r" ? "total R" : `net P&L in ${report.basis.currency}`;

  if (report.status === "future") {
    return <p className="text-sm text-muted">This period has not started, so there is nothing to report yet.</p>;
  }

  return (
    <div className="space-y-10">
      {o.trades === 0 ? (
        <p className="border border-rule-soft px-4 py-3 text-sm text-ink-2">
          No closed trades {report.status === "provisional" ? "so far in this period" : "in this period"}. Open and cancelled trades never count.
        </p>
      ) : null}

      <Block title="Overall">
        <StatGrid
          stats={[
            { label: "Trades", value: o.trades, sub: `${o.wins} W · ${o.losses} L · ${o.breakevens} BE` },
            { label: "Win rate", value: formatPercent(o.winRate), sub: "wins ÷ (wins + losses)" },
            { label: "Total R", value: formatR(o.totalR), sub: `${o.rTrades} of ${o.trades} trades with R` },
            { label: "Average R", value: formatR(o.averageR), sub: "per trade with R" },
            { label: "Expectancy", value: perCurrency(o.expectancy.map((x) => ({ currency: x.currency, text: formatMoney(x.value, x.currency) }))), sub: "net ÷ trades, per currency" },
            { label: "Profit factor", value: perCurrency(o.profitFactor.map((x) => ({ currency: x.currency, text: x.value === null ? "—" : formatNumber(x.value) }))), sub: "— when there are no losses" },
            { label: "Trading days", value: o.tradingDays },
            { label: "Net P&L", value: perCurrency(o.pnl.map((x) => ({ currency: x.currency, text: formatMoney(x.net, x.currency) }))), sub: "per currency, never mixed" },
            {
              label: "Max drawdown (closed-trade)",
              value: perCurrency(o.closedTradeDrawdown.map((x) => ({ currency: x.currency, text: formatMoney(x.amount, x.currency, false) }))),
              sub: "fall of cumulative closed-trade net",
            },
          ]}
        />
        {report.scope === "combined" && o.pnl.length ? (
          o.converted ? (
            <p className="meta mt-3 normal-case tracking-normal text-ink-2">
              Combined total {formatMoney(o.converted.total, o.converted.currency)}. {o.converted.method}{" "}
              {o.converted.parts
                .filter((x) => x.currency !== o.converted?.currency)
                .map((x) => `${x.currency} → ${o.converted?.currency} at ${formatNumber(x.rate, 6)}${x.asOf ? ` (${x.asOf})` : ""}`)
                .join("; ")}
            </p>
          ) : o.conversionMissing.length ? (
            <p className="meta mt-3 normal-case tracking-normal text-muted">
              No combined total: there is no manual rate for {o.conversionMissing.join(", ")}. Totals are listed per currency.
            </p>
          ) : null
        ) : null}
      </Block>

      {o.trades > 0 ? (
        <Block title={report.kind === "monthly" ? "R per week" : "R per trading day"}>
          {report.kind === "monthly" && report.monthly ? (
            <RBars title="R per week" rows={report.monthly.weeks.filter((w) => w.status !== "future").map((w) => ({ label: `W${w.index}`, r: w.r }))} />
          ) : (
            <RBars title="R per trading day" rows={report.days.map((d) => ({ label: formatDateKey(d.date).slice(0, 6), r: d.r }))} />
          )}
        </Block>
      ) : null}

      {o.trades > 0 ? (
        <Block title="Trade performance" note={`Ranked by ${rankedBy}.`}>
          <dl className="grid gap-px bg-rule-soft sm:grid-cols-2">
            <Pair label="Best trade" value={<TradeLink trade={p.bestTrade} print={print} />} />
            <Pair label="Worst trade" value={<TradeLink trade={p.worstTrade} print={print} />} />
            <Pair label="Best setup" value={<Ranked row={p.bestSetup} />} sub={`Setups and strategies with at least ${p.setupMinSample} trade${p.setupMinSample === 1 ? "" : "s"}`} />
            <Pair label="Worst setup" value={<Ranked row={p.worstSetup} />} />
            <Pair label="Best instrument" value={<Ranked row={p.bestInstrument} />} />
            <Pair label="Average winning / losing R" value={`${formatR(p.averageWinR)} / ${formatR(p.averageLossR)}`} />
          </dl>
          <div className="mt-6">
            <BreakdownTable caption="Long vs short" first="Direction" rows={[p.long, p.short].filter((x): x is BreakdownRow => x !== null)} />
          </div>
        </Block>
      ) : null}

      {o.trades > 0 ? (
        <Block title={report.kind === "monthly" ? "Execution quality" : "Execution"}>
          <StatGrid
            stats={[
              { label: "Rule compliance", value: formatPercent(e.ruleCompliance.rate), sub: `${e.ruleCompliance.followed} of ${e.ruleCompliance.recorded} recorded` },
              {
                label: "Plan followed",
                value: formatPercent(e.plan.rate),
                sub: `yes ${e.plan.yes} · partial ${e.plan.partial} · no ${e.plan.no}${e.plan.unrecorded ? ` · not recorded ${e.plan.unrecorded}` : ""}`,
              },
              { label: "Avg execution rating", value: e.executionRating.average === null ? "—" : `${formatNumber(e.executionRating.average)} / 5`, sub: `${e.executionRating.rated} rated` },
              { label: "Avg discipline rating", value: e.disciplineRating.average === null ? "—" : `${formatNumber(e.disciplineRating.average)} / 5`, sub: `${e.disciplineRating.rated} rated` },
              { label: "Trades with mistakes", value: e.tradesWithMistakes, sub: `of ${o.trades}` },
            ]}
          />
          <div className="mt-6 grid gap-8 lg:grid-cols-2">
            <div>
              <h4 className="label mb-3 text-ink">{report.kind === "monthly" ? "Mistake frequency" : "Most common mistakes"}</h4>
              {e.mistakes.length ? (
                <CountList rows={e.mistakes} />
              ) : (
                <p className="text-sm text-muted">No mistake tags on these trades.</p>
              )}
            </div>
            <div>
              <h4 className="label mb-3 text-ink">Recurring mistakes</h4>
              {e.recurring.length ? (
                <ul className="divide-y divide-rule-soft border-y border-rule-soft text-sm">
                  {e.recurring.map((m) => (
                    <li key={m.key} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                      <span className="text-ink">{m.key}</span>
                      <span className="meta normal-case tracking-normal text-muted">
                        {[
                          m.reasons.includes("repeated") ? `${m.count} trades` : null,
                          m.reasons.includes("consecutive_weeks") ? `consecutive weeks from ${m.weeks.map((w) => formatDateKey(w)).join(", ")}` : null,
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
        </Block>
      ) : null}

      {report.sessions && report.sessions.trades > 0 ? (
        <Block title={report.kind === "monthly" ? "Session performance" : "Sessions"} note={report.sessions.forexOnly ? "Forex trades only; crypto trades have no session." : "Forex sessions by entry time."}>
          <BreakdownTable caption="Sessions" first="Session" rows={report.sessions.rows} />
        </Block>
      ) : null}

      {o.trades > 0 ? (
        <Block title={report.kind === "monthly" ? "Strategy performance" : "Setups and strategies"}>
          {report.setups.length ? <BreakdownTable caption="Setups and strategies" first="Setup / strategy" rows={report.setups} /> : <p className="text-sm text-muted">No setups or strategies on these trades.</p>}
          {report.instruments.length > 1 ? (
            <div className="mt-6">
              <BreakdownTable caption="Instruments" first="Instrument" rows={report.instruments} />
            </div>
          ) : null}
        </Block>
      ) : null}

      {report.monthly ? <MonthlyBlocks report={report} /> : null}
    </div>
  );
}

function MonthlyBlocks({ report }: { report: ReviewReport }) {
  const m = report.monthly!;
  return (
    <>
      <Block title="Week by week" note="Monday–Sunday weeks, clipped to the month.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
            <caption className="sr-only">Week by week</caption>
            <thead>
              <tr className="border-b border-ink">
                <Th>Week</Th>
                <Th right>Trades</Th>
                <Th right>W / L / BE</Th>
                <Th right>R</Th>
                <Th right>Net P&amp;L</Th>
              </tr>
            </thead>
            <tbody>
              {m.weeks.map((w) => (
                <tr key={w.weekStart} className="border-b border-rule-soft">
                  <td className="py-2 pr-4">
                    {w.label}
                    {w.status === "provisional" ? <span className="meta ml-2 normal-case tracking-normal">to date</span> : null}
                    {w.status === "future" ? <span className="meta ml-2 normal-case tracking-normal">not started</span> : null}
                    {m.bestWeek?.index === w.index ? <span className="meta ml-2 text-ink">best</span> : null}
                    {m.worstWeek?.index === w.index ? <span className="meta ml-2 text-ink">worst</span> : null}
                  </td>
                  <Td>{w.trades}</Td>
                  <Td>{w.trades ? `${w.wins} / ${w.losses} / ${w.breakevens}` : "—"}</Td>
                  <Td strong={w.r !== null && w.r < 0}>{formatR(w.r)}</Td>
                  <Td>{formatAmounts(w.net)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="meta mt-3 normal-case tracking-normal text-ink-2">
          Best week: {m.bestWeek ? m.bestWeek.label : "—"} · Worst week: {m.worstWeek ? m.worstWeek.label : "—"}
        </p>
        {m.trend.length ? (
          <p className="meta mt-2 normal-case tracking-normal text-ink-2">
            Trend (R per week, running total):{" "}
            {m.trend.map((t, i) => (
              <span key={i} className="tabular">
                {i ? " → " : ""}W{i + 1} {formatR(t.r)} ({formatR(t.cumulativeR)})
              </span>
            ))}
          </p>
        ) : null}
      </Block>

      {m.mistakeFrequency.length ? (
        <Block title="Mistakes by week">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] border-collapse text-left text-sm">
              <caption className="sr-only">Mistakes by week</caption>
              <thead>
                <tr className="border-b border-ink">
                  <Th>Mistake</Th>
                  {m.weeks.map((w) => (
                    <Th key={w.index} right>
                      W{w.index}
                    </Th>
                  ))}
                  <Th right>Total</Th>
                </tr>
              </thead>
              <tbody>
                {m.mistakeFrequency.map((row) => (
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
        </Block>
      ) : null}
    </>
  );
}

/* --------------------------------- Parts --------------------------------- */

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="review-block border-t border-rule pt-3">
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

function TradeLink({ trade, print }: { trade: TradeRef | null; print: boolean }) {
  if (!trade) return <span className="text-muted">—</span>;
  const text = (
    <>
      {trade.instrument} · {formatDateKey(trade.tradeDate)} · <span className="tabular">{formatR(trade.r)}</span> ·{" "}
      <span className="tabular">{formatMoney(trade.net, trade.currency)}</span>
    </>
  );
  if (print || !trade.assetClass) return <span>{text}</span>;
  return (
    <Link href={`/${trade.assetClass}/trades/${trade.id}`} className="underline decoration-rule-soft underline-offset-4 hover:decoration-ink">
      {text}
    </Link>
  );
}

function Ranked({ row }: { row: RankedRow | null }) {
  if (!row) return <span className="text-muted">—</span>;
  return (
    <span>
      {row.label} · <span className="tabular">{formatR(row.totalR)}</span> · <span className="tabular">{formatAmounts(row.net)}</span>{" "}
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

function BreakdownTable({ caption, first, rows }: { caption: string; first: string; rows: BreakdownRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-ink">
            <Th>{first}</Th>
            <Th right>Trades</Th>
            <Th right>W / L / BE</Th>
            <Th right>Win rate</Th>
            <Th right>Total R</Th>
            <Th right>Net P&amp;L</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-b border-rule-soft ${r.trades ? "" : "text-muted"}`}>
              <td className="py-2 pr-4">{r.label}</td>
              <Td>{r.trades}</Td>
              <Td>{r.trades ? `${r.wins} / ${r.losses} / ${r.breakevens}` : "—"}</Td>
              <Td>{formatPercent(r.winRate)}</Td>
              <Td strong={r.totalR !== null && r.totalR < 0}>{formatR(r.totalR)}</Td>
              <Td>{formatAmounts(r.net)}</Td>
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
