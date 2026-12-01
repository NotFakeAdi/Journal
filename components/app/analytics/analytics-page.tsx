import Link from "next/link";
import { ASSET_CLASS_LABELS, type AssetClass, type Direction } from "@/lib/journal/constants";
import { loadAnalytics, loadFilterOptions } from "@/lib/journal/server/analytics";
import { Notice, Panel } from "@/components/ui/ui";
import { formatNumber } from "@/components/ui/format";
import { Section } from "@/components/ui/section";
import { DistributionBars, EquityCurveChart, NetBarChart } from "./charts";
import { CoreStatsGrid, GroupTable, LongShortBlock } from "./blocks";
import { JournalFilterBar } from "./filter-bar";

export type AnalyticsSearchParams = {
  from?: string;
  to?: string;
  accountId?: string;
  firmId?: string;
  phaseId?: string;
  direction?: string;
  strategyId?: string;
  instrumentId?: string;
};

export async function AnalyticsPageBody({ assetClass, searchParams, basePath }: { assetClass: AssetClass; searchParams: AnalyticsSearchParams; basePath: string }) {
  const filter = {
    from: searchParams.from || undefined,
    to: searchParams.to || undefined,
    accountId: searchParams.accountId || undefined,
    firmId: searchParams.firmId || undefined,
    phaseId: searchParams.phaseId || undefined,
    direction: (searchParams.direction as Direction) || undefined,
    strategyId: searchParams.strategyId || undefined,
    instrumentId: assetClass === "crypto" ? searchParams.instrumentId || undefined : undefined,
  };
  const [report, options] = await Promise.all([loadAnalytics(assetClass, filter), loadFilterOptions(assetClass)]);

  return (
    <div className="space-y-8">
      <JournalFilterBar action={basePath} options={options} values={filter} showDirection showStrategy showInstrument={assetClass === "crypto"} />

      {report.tradesConsidered === 0 ? (
        <Notice tone="info">
          No closed {ASSET_CLASS_LABELS[assetClass]} trades match these filters yet.{" "}
          <Link href={`/${assetClass}/trades`} className="underline underline-offset-4">
            Add a trade
          </Link>
          .
        </Notice>
      ) : null}

      {report.currencies.map((block) => (
        <div key={block.currency} className="space-y-8">
          {report.currencies.length > 1 ? <p className="label border-b border-ink pb-2">{block.currency}</p> : null}

          <Section title={`Core stats${report.currencies.length > 1 ? ` · ${block.currency}` : ""}`}>
            <CoreStatsGrid summary={block.summary} currency={block.currency} />
          </Section>

          <Section title="Equity curve" description="Cumulative closed-trade P&L, in trade-closing order.">
            <EquityCurveChart points={block.equityCurve} currency={block.currency} />
          </Section>

          <div className="grid gap-8 lg:grid-cols-3">
            <Section title="Daily P&L">
              <NetBarChart rows={block.daily.slice(-14).map((d) => ({ label: d.date.slice(5), net: d.net }))} currency={block.currency} />
            </Section>
            <Section title="Weekly P&L">
              <NetBarChart rows={block.weekly.slice(-12).map((w) => ({ label: w.period.slice(5), net: w.net }))} currency={block.currency} />
            </Section>
            <Section title="Monthly P&L">
              <NetBarChart rows={block.monthly.map((m) => ({ label: m.period.slice(0, 7), net: m.net }))} currency={block.currency} />
            </Section>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="R distribution">
              <DistributionBars buckets={block.rDistribution} />
            </Section>
            <Section title="P&L distribution" description={`${block.currency}, equal-width buckets across this filter's range.`}>
              <DistributionBars buckets={block.pnlDistribution} />
            </Section>
          </div>

          <Section title="Long vs short">
            <LongShortBlock long={block.long} short={block.short} currency={block.currency} />
          </Section>

          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="By weekday">
              <GroupTable rows={block.byWeekday} keyLabel="Weekday" currency={block.currency} />
            </Section>
            <Section title="By hour of day" description="Journal time zone.">
              <GroupTable rows={block.byHour} keyLabel="Hour" currency={block.currency} />
            </Section>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="By setup">
              <GroupTable rows={block.bySetup} keyLabel="Setup" currency={block.currency} />
            </Section>
            <Section title="By strategy">
              <GroupTable rows={block.byStrategy} keyLabel="Strategy" currency={block.currency} />
            </Section>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="By timeframe">
              <GroupTable rows={block.byTimeframe} keyLabel="Timeframe" currency={block.currency} />
            </Section>
            <Section title="By emotion (before entry)">
              <GroupTable rows={block.byEmotion} keyLabel="Emotion" currency={block.currency} />
            </Section>
          </div>

          <Section title="By mistake">
            <GroupTable rows={block.byMistake} keyLabel="Mistake" currency={block.currency} />
          </Section>

          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="By account">
              <GroupTable rows={block.byAccount} keyLabel="Account" currency={block.currency} />
            </Section>
            <Section title="By phase">
              <GroupTable rows={block.byPhase} keyLabel="Phase" currency={block.currency} />
            </Section>
          </div>

          {assetClass === "forex" ? (
            <div className="grid gap-8 lg:grid-cols-2">
              <Section title="By session">{block.bySession ? <GroupTable rows={block.bySession} keyLabel="Session" currency={block.currency} /> : null}</Section>
              <Section title="Pips">
                <p className="font-mono text-2xl tabular">{block.pips ? formatNumber(block.pips.total) : "—"}</p>
                <p className="meta mt-1">Average {block.pips?.average ?? "—"} pips/trade</p>
              </Section>
            </div>
          ) : (
            <>
              <div className="grid gap-8 lg:grid-cols-2">
                <Section title="By instrument">{block.byInstrument ? <GroupTable rows={block.byInstrument} keyLabel="Instrument" currency={block.currency} /> : null}</Section>
                <Section title="Holding time">{block.byHoldBucket ? <GroupTable rows={block.byHoldBucket} keyLabel="Held for" currency={block.currency} /> : null}</Section>
              </div>
              <Section title="Fees &amp; funding">
                <dl className="grid grid-cols-2 gap-4 text-sm sm:w-80">
                  <div>
                    <dt className="meta">Fees</dt>
                    <dd className="font-mono tabular">
                      {formatNumber(block.fees ?? 0)} {block.currency}
                    </dd>
                  </div>
                  <div>
                    <dt className="meta">Funding</dt>
                    <dd className="font-mono tabular">
                      {formatNumber(block.funding ?? 0)} {block.currency}
                    </dd>
                  </div>
                </dl>
              </Section>
            </>
          )}
        </div>
      ))}

      <Section title="Rule compliance &amp; plan followed">
        <div className="grid gap-6 sm:grid-cols-2">
          <Panel title="Rule adherence">
            <p className="font-mono text-2xl tabular">{report.ruleAdherence === null ? "—" : `${report.ruleAdherence}%`}</p>
            <p className="meta mt-1">
              {report.ruleFollowed} of {report.ruleTrades} rule-checked trades
            </p>
          </Panel>
          <Panel title="Plan followed">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="meta">Yes</dt>
                <dd className="font-mono tabular">{report.planFollowed.yes}</dd>
              </div>
              <div>
                <dt className="meta">Partial</dt>
                <dd className="font-mono tabular">{report.planFollowed.partial}</dd>
              </div>
              <div>
                <dt className="meta">No</dt>
                <dd className="font-mono tabular">{report.planFollowed.no}</dd>
              </div>
              <div>
                <dt className="meta">Not recorded</dt>
                <dd className="font-mono tabular">{report.planFollowed.unknown}</dd>
              </div>
            </dl>
          </Panel>
        </div>
      </Section>

      <Section title="Risk consistency">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
          <div>
            <dt className="meta">Avg risk %</dt>
            <dd className="font-mono tabular">{report.riskConsistency.avgRiskPct ?? "—"}</dd>
          </div>
          <div>
            <dt className="meta">Min risk %</dt>
            <dd className="font-mono tabular">{report.riskConsistency.minRiskPct ?? "—"}</dd>
          </div>
          <div>
            <dt className="meta">Max risk %</dt>
            <dd className="font-mono tabular">{report.riskConsistency.maxRiskPct ?? "—"}</dd>
          </div>
          <div>
            <dt className="meta">Avg planned R:R</dt>
            <dd className="font-mono tabular">{report.riskConsistency.avgPlannedRR ?? "—"}</dd>
          </div>
          <div>
            <dt className="meta">Avg realized R</dt>
            <dd className="font-mono tabular">{report.riskConsistency.avgRealizedR ?? "—"}</dd>
          </div>
        </dl>
      </Section>

      <aside className="flex gap-4 border-t border-rule-soft pt-5 text-[0.8125rem] leading-relaxed text-muted">
        <span className="label shrink-0 pt-px text-ink">How these are calculated</span>
        <p className="max-w-3xl">
          Only closed trades with a net P&L count. Win rate and loss rate exclude breakevens (a trade within the breakeven R/amount set in Journal
          settings); the breakeven rate is reported on its own. Profit factor is gross profit ÷ gross loss (shown as “—” with no losses). Max
          drawdown is the largest peak-to-trough fall of cumulative closed-trade P&L — a closed-trade drawdown, not an intraday equity drawdown.
          Money figures are never mixed across currencies.
        </p>
      </aside>
    </div>
  );
}
