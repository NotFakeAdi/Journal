import type { ReactNode } from "react";
import Link from "next/link";
import { ASSET_CLASS_LABELS, type AssetClass, type Direction } from "@/lib/journal/constants";
import { countEligibleTrades, loadAnalytics, loadFilterOptions, resolvePeriodPreset, type AnalyticsFilter, type AnalyticsScope } from "@/lib/journal/server/analytics";
import { Notice, Panel } from "@/components/ui/ui";
import { formatMoney, formatNumber } from "@/components/ui/format";
import { Section } from "@/components/ui/section";
import { Collapsible } from "@/components/motion";
import { DistributionBars, EquityCurveChart, NetBarChart } from "./charts";
import { InteractiveEquityCurve, InteractiveHistogram } from "./interactive-charts";
import { CoreStatsGrid, GroupTable, LongShortBlock } from "./blocks";
import { JournalFilterBar } from "./filter-bar";
import { UnifiedFilterBar, type UnifiedAnalyticsValues } from "./unified-filter-bar";

/**
 * A secondary breakdown block ("By setup", "By weekday", …): same editorial
 * title/description as `Section`, but genuinely collapsible — there are a
 * lot of these per page, open by default so nothing that was visible
 * before is hidden now, just foldable once a reader has seen it.
 */
function CollapsibleSection({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <Collapsible
      defaultOpen
      title={
        <span className="flex flex-col gap-0.5">
          <span>{title}</span>
          {description ? <span className="text-[0.8125rem] font-normal normal-case tracking-normal text-muted">{description}</span> : null}
        </span>
      }
    >
      {children}
    </Collapsible>
  );
}

export type AnalyticsSearchParams = {
  from?: string;
  to?: string;
  accountId?: string;
  firmId?: string;
  phaseId?: string;
  direction?: string;
  strategyId?: string;
  instrumentId?: string;
  entryModel?: string;
  confluence?: string;
};

/** Note under every multi-membership breakdown (entry models, confluences). */
const MULTI_ROW_NOTE = "A trade can appear in several rows (once per entry model or confluence it has), so the rows don't add up to the total.";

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
    entryModel: searchParams.entryModel || undefined,
    confluence: searchParams.confluence || undefined,
  };
  const [report, options] = await Promise.all([loadAnalytics(assetClass, filter), loadFilterOptions(assetClass)]);

  return (
    <div className="motion-list space-y-8">
      <JournalFilterBar action={basePath} options={options} values={filter} showDirection showStrategy showInstrument={assetClass === "crypto"} showContext />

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
            <CollapsibleSection title="By weekday">
              <GroupTable rows={block.byWeekday} keyLabel="Weekday" currency={block.currency} />
            </CollapsibleSection>
            <CollapsibleSection title="By hour of day" description="Journal time zone.">
              <GroupTable rows={block.byHour} keyLabel="Hour" currency={block.currency} />
            </CollapsibleSection>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <CollapsibleSection title="By setup">
              <GroupTable rows={block.bySetup} keyLabel="Setup" currency={block.currency} />
            </CollapsibleSection>
            <CollapsibleSection title="By strategy">
              <GroupTable rows={block.byStrategy} keyLabel="Strategy" currency={block.currency} />
            </CollapsibleSection>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <CollapsibleSection title="By entry model" description={MULTI_ROW_NOTE}>
              <GroupTable rows={block.byEntryModel} keyLabel="Entry model" currency={block.currency} />
            </CollapsibleSection>
            <CollapsibleSection title="By confluence" description={MULTI_ROW_NOTE}>
              <GroupTable rows={block.byConfluence} keyLabel="Confluence" currency={block.currency} />
            </CollapsibleSection>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            <CollapsibleSection title="By timeframe">
              <GroupTable rows={block.byTimeframe} keyLabel="Timeframe" currency={block.currency} />
            </CollapsibleSection>
            <CollapsibleSection title="By emotion (before entry)">
              <GroupTable rows={block.byEmotion} keyLabel="Emotion" currency={block.currency} />
            </CollapsibleSection>
          </div>

          <CollapsibleSection title="By mistake">
            <GroupTable rows={block.byMistake} keyLabel="Mistake" currency={block.currency} />
          </CollapsibleSection>

          <div className="grid gap-8 lg:grid-cols-2">
            <CollapsibleSection title="By account">
              <GroupTable rows={block.byAccount} keyLabel="Account" currency={block.currency} />
            </CollapsibleSection>
            <CollapsibleSection title="By phase">
              <GroupTable rows={block.byPhase} keyLabel="Phase" currency={block.currency} />
            </CollapsibleSection>
          </div>

          {assetClass === "forex" ? (
            <div className="grid gap-8 lg:grid-cols-2">
              <CollapsibleSection title="By session">{block.bySession ? <GroupTable rows={block.bySession} keyLabel="Session" currency={block.currency} /> : null}</CollapsibleSection>
              <CollapsibleSection title="Pips">
                <p className="font-mono text-2xl tabular">{block.pips ? formatNumber(block.pips.total) : "—"}</p>
                <p className="meta mt-1">Average {block.pips?.average ?? "—"} pips/trade</p>
              </CollapsibleSection>
            </div>
          ) : (
            <>
              <div className="grid gap-8 lg:grid-cols-2">
                <CollapsibleSection title="By instrument">{block.byInstrument ? <GroupTable rows={block.byInstrument} keyLabel="Instrument" currency={block.currency} /> : null}</CollapsibleSection>
                <CollapsibleSection title="Holding time">{block.byHoldBucket ? <GroupTable rows={block.byHoldBucket} keyLabel="Held for" currency={block.currency} /> : null}</CollapsibleSection>
              </div>
              <CollapsibleSection title="Fees &amp; funding">
                <dl className="grid grid-cols-2 gap-4 text-sm sm:w-80">
                  <div>
                    <dt className="meta">Fees</dt>
                    <dd className="font-mono tabular">
                      {formatMoney(block.fees ?? 0)} {block.currency}
                    </dd>
                  </div>
                  <div>
                    <dt className="meta">Funding</dt>
                    <dd className="font-mono tabular">
                      {formatMoney(block.funding ?? 0)} {block.currency}
                    </dd>
                  </div>
                </dl>
              </CollapsibleSection>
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

/* ---------------------------- Unified /analytics --------------------------- */

export type UnifiedAnalyticsSearchParams = UnifiedAnalyticsValues;

/**
 * The full cross-division analytics page: Forex, Crypto or both, with period
 * presets (and a "last 100 trades" option), filters in the URL, and the
 * richer blocks (R-and-money equity curves, histograms, ratings, mistake
 * frequency, streaks) the per-division /forex/analytics and /crypto/analytics
 * pages don't need. Those two stay as simple pre-filtered views of
 * AnalyticsPageBody above.
 */
export async function UnifiedAnalyticsPageBody({ searchParams, basePath }: { searchParams: UnifiedAnalyticsSearchParams; basePath: string }) {
  const assetClass: AnalyticsScope = searchParams.assetClass === "forex" || searchParams.assetClass === "crypto" ? searchParams.assetClass : "all";
  const preset = searchParams.preset || "all";
  const last100 = searchParams.last100 === "1";

  const baseFilter: AnalyticsFilter = {
    accountId: searchParams.accountId || undefined,
    firmId: searchParams.firmId || undefined,
    phaseId: searchParams.phaseId || undefined,
    direction: (searchParams.direction as Direction) || undefined,
    strategyId: searchParams.strategyId || undefined,
    setupId: searchParams.setupId || undefined,
    instrumentId: searchParams.instrumentId || undefined,
    session: searchParams.session || undefined,
    timeframe: searchParams.timeframe || undefined,
    entryModel: searchParams.entryModel || undefined,
    confluence: searchParams.confluence || undefined,
  };

  const eligibleTrades = await countEligibleTrades(assetClass, baseFilter);
  const range = last100 || preset === "all" ? {} : await resolvePeriodPreset(preset, searchParams.from, searchParams.to);
  const filter: AnalyticsFilter = { ...baseFilter, ...range, lastN: last100 ? 100 : undefined };

  const [report, options] = await Promise.all([loadAnalytics(assetClass, filter), loadFilterOptions(assetClass)]);
  const label = assetClass === "all" ? "Forex & Crypto" : ASSET_CLASS_LABELS[assetClass];

  return (
    <div className="motion-list space-y-8">
      <UnifiedFilterBar action={basePath} options={options} values={searchParams} eligibleTrades={eligibleTrades} />

      <p className="meta text-muted">
        {report.lastN ? `Last ${report.lastN} closed trades` : report.from || report.to ? `${report.from ?? "the start"} to ${report.to ?? "now"}` : "All time"} · {label}
      </p>

      {report.tradesConsidered === 0 ? (
        <Notice tone="info">
          No closed trades match these filters yet.{" "}
          <Link href="/trades/new" className="underline underline-offset-4">
            Add a trade
          </Link>
          .
        </Notice>
      ) : (
        <>
          <Section title="Equity curve (R)" description="Cumulative realized R, in trade-closing order — comparable across Forex and Crypto.">
            <InteractiveEquityCurve points={report.rEquityCurve.map((p) => ({ at: p.at, net: p.r, cumulative: p.cumulative }))} currency="R" label="Cumulative R" />
          </Section>

          {assetClass === "all" && report.currencies.length === 1 && report.currencies[0]?.byAssetClass ? (
            <Section title="By asset class">
              <GroupTable rows={report.currencies[0].byAssetClass ?? []} keyLabel="Division" currency={report.currencies[0].currency} />
            </Section>
          ) : null}

          {report.currencies.map((block) => (
            <div key={block.currency} className="space-y-8">
              {report.currencies.length > 1 ? <p className="label border-b border-ink pb-2">{block.currency}</p> : null}

              <Section title={`Core stats${report.currencies.length > 1 ? ` · ${block.currency}` : ""}`}>
                <CoreStatsGrid summary={block.summary} currency={block.currency} />
              </Section>

              <Section title="Equity curve (P&L)" description={`Cumulative closed-trade P&L, ${block.currency} only — never summed with another currency.`}>
                <InteractiveEquityCurve points={block.equityCurve} currency={block.currency} />
              </Section>

              <div className="grid gap-8 lg:grid-cols-2">
                <Section title="R-multiple distribution" description="Fixed bins across every eligible trade in this currency.">
                  <InteractiveHistogram buckets={block.rDistribution} totalEligible={block.summary.trades} />
                </Section>
                <Section title="P&L distribution" description={`${block.currency}, equal-width buckets across this filter's range.`}>
                  <InteractiveHistogram buckets={block.pnlDistribution} totalEligible={block.summary.trades} />
                </Section>
              </div>

              <Section title="Long vs short">
                <LongShortBlock long={block.long} short={block.short} currency={block.currency} />
              </Section>

              <div className="grid gap-8 lg:grid-cols-2">
                <CollapsibleSection title="By setup">
                  <GroupTable rows={block.bySetup} keyLabel="Setup" currency={block.currency} />
                </CollapsibleSection>
                <CollapsibleSection title="By strategy">
                  <GroupTable rows={block.byStrategy} keyLabel="Strategy" currency={block.currency} />
                </CollapsibleSection>
              </div>

              <div className="grid gap-8 lg:grid-cols-2">
                <CollapsibleSection title="By entry model" description={MULTI_ROW_NOTE}>
                  <GroupTable rows={block.byEntryModel} keyLabel="Entry model" currency={block.currency} />
                </CollapsibleSection>
                <CollapsibleSection title="By confluence" description={MULTI_ROW_NOTE}>
                  <GroupTable rows={block.byConfluence} keyLabel="Confluence" currency={block.currency} />
                </CollapsibleSection>
              </div>

              {block.bySession ? (
                <CollapsibleSection title="By session" description="Forex only.">
                  <GroupTable rows={block.bySession} keyLabel="Session" currency={block.currency} />
                </CollapsibleSection>
              ) : null}

              <div className="grid gap-8 lg:grid-cols-2">
                <Section title="Daily P&L">
                  <NetBarChart rows={block.daily.slice(-14).map((d) => ({ label: d.date.slice(5), net: d.net }))} currency={block.currency} />
                </Section>
                <Section title="Monthly P&L">
                  <NetBarChart rows={block.monthly.map((m) => ({ label: m.period.slice(0, 7), net: m.net }))} currency={block.currency} />
                </Section>
              </div>
            </div>
          ))}

          <Section title="Execution &amp; discipline" description="Self-rated 1–5 on each trade, averaged over the trades that recorded one.">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:w-96">
              <div>
                <dt className="meta">Avg execution</dt>
                <dd className="font-mono tabular text-xl">{report.ratings.avgExecution ?? "—"}</dd>
                <dd className="meta mt-0.5 text-muted">{report.ratings.executionTrades} rated trades</dd>
              </div>
              <div>
                <dt className="meta">Avg discipline</dt>
                <dd className="font-mono tabular text-xl">{report.ratings.avgDiscipline ?? "—"}</dd>
                <dd className="meta mt-0.5 text-muted">{report.ratings.disciplineTrades} rated trades</dd>
              </div>
            </dl>
          </Section>

          <Section title="Mistake frequency" description="How often each mistake tag appears on an eligible trade.">
            {report.mistakeFrequency.length ? (
              <ul className="space-y-2">
                {report.mistakeFrequency.map((m) => (
                  <li key={m.key} className="flex items-center justify-between gap-4 border-b border-rule-soft pb-2 text-sm">
                    <span>{m.key}</span>
                    <span className="font-mono tabular">{m.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No mistakes tagged on these trades.</p>
            )}
          </Section>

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
        </>
      )}

      <aside className="flex gap-4 border-t border-rule-soft pt-5 text-[0.8125rem] leading-relaxed text-muted">
        <span className="label shrink-0 pt-px text-ink">How these are calculated</span>
        <p className="max-w-3xl">
          Only closed trades with a net P&L count. Win rate and loss rate exclude breakevens; profit factor is gross profit ÷ gross loss (“—” with
          no losses). Max drawdown is the largest peak-to-trough fall of cumulative closed-trade P&L — a closed-trade drawdown, not an intraday
          equity drawdown. Money is never summed across currencies; R is comparable across Forex and Crypto. &ldquo;Last 100 trades&rdquo; picks
          the 100 most-recently-closed eligible trades regardless of the date filter.
        </p>
      </aside>
    </div>
  );
}
