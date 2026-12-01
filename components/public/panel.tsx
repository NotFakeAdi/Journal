import Link from "next/link";
import { BarRows, CountBarRows } from "@/components/journal/BarRows";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { EquityCurve } from "@/components/journal/EquityCurve";
import { StatGrid, type Stat } from "@/components/journal/StatGrid";
import { TradeTable } from "@/components/journal/TradeTable";
import { formatMoney, formatMonthKey, formatPercent, formatR, pnlClass } from "@/components/journal/format";
import { SESSION_LABELS, type AssetClass } from "@/lib/journal/constants";
import { getDivisionSnapshot, getPublicAccountGoals } from "@/lib/journal/server/public";
import { AccountGoals } from "@/components/journal/AccountGoals";

const DIVISION_LABEL: Record<AssetClass, string> = { forex: "Forex", crypto: "Crypto" };

/** The main stat grid shared by both divisions. */
function summaryStats(snapshot: Awaited<ReturnType<typeof getDivisionSnapshot>>): Stat[] {
  const s = snapshot.summary;
  const currency = snapshot.mainCurrency ?? "USD";
  if (!s) return [{ label: "Trades", value: "0" }];
  return [
    { label: "Net P&L", value: <span className={pnlClass(s.net)}>{formatMoney(s.net, currency)}</span> },
    { label: "Win rate", value: formatPercent(s.winRate), sub: `${s.wins}W / ${s.losses}L / ${s.breakevens}BE` },
    { label: "Profit factor", value: s.profitFactor !== null ? s.profitFactor.toFixed(2) : "—" },
    { label: "Expectancy", value: s.expectancy !== null ? formatMoney(s.expectancy, currency) : "—" },
    { label: "Average R", value: formatR(s.averageR), sub: `${s.rTrades} trade(s) with R` },
    { label: "Max drawdown", value: formatMoney(-Math.abs(s.maxDrawdown), currency, false) },
  ];
}

export async function DivisionPanel({ assetClass }: { assetClass: AssetClass }) {
  const [snapshot, goals] = await Promise.all([getDivisionSnapshot(assetClass), getPublicAccountGoals({ assetClass })]);
  const label = DIVISION_LABEL[assetClass];
  const currency = snapshot.mainCurrency ?? "USD";

  return (
    <>
      <header className="container-page pt-7 md:pt-10">
        <Eyebrow>{label} journal</Eyebrow>
        <h1 className="headline mt-4 text-[2.6rem] leading-[0.98] sm:text-6xl">{label} trading</h1>
        {snapshot.byCurrency.length > 1 ? (
          <p className="meta mt-3 normal-case tracking-normal text-muted">
            Figures below are in {currency} ({snapshot.byCurrency.find((c) => c.currency === currency)?.summary.trades} of {snapshot.trades.length} trades).
            Other currencies: {snapshot.byCurrency.filter((c) => c.currency !== currency).map((c) => `${c.currency} ${formatMoney(c.summary.net, c.currency)}`).join(", ")}.
          </p>
        ) : null}
      </header>

      <section className="container-page mt-8">
        <StatGrid stats={summaryStats(snapshot)} />
      </section>

      {goals.length ? (
        <section className="container-page mt-12">
          <h2 className="label border-b border-ink pb-3 text-ink">Accounts in progress</h2>
          <div className="mt-6 space-y-10">
            {goals.map((a) => (
              <div key={a.slug}>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <Link href={`/journal/accounts/${a.slug}`} className="headline text-2xl hover:text-accent">
                      {a.nickname}
                    </Link>
                    {a.firmName || a.phaseName ? (
                      <p className="meta mt-1 normal-case tracking-normal text-muted">{[a.firmName, a.phaseName].filter(Boolean).join(" · ")}</p>
                    ) : null}
                  </div>
                  <Link href={`/journal/accounts/${a.slug}`} className="label link-underline text-ink-2 hover:text-ink">
                    Account →
                  </Link>
                </div>
                <AccountGoals inputs={a.inputs} preparedAt={a.preparedAt} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="container-page mt-12">
        <h2 className="label border-b border-ink pb-3 text-ink">Equity curve</h2>
        <div className="mt-6">
          <EquityCurve points={snapshot.equity} currency={currency} title={`${label} cumulative P&L`} />
        </div>
      </section>

      {snapshot.monthly.length ? (
        <section className="container-page mt-12">
          <h2 className="label border-b border-ink pb-3 text-ink">Monthly performance</h2>
          <div className="mt-6 overflow-x-auto border border-rule-soft">
            <table className="w-full min-w-[480px] border-collapse text-sm">
              <thead>
                <tr className="label border-b border-rule-soft bg-paper-2/60 text-muted">
                  <th className="p-2.5 text-left">Month</th>
                  <th className="p-2.5 text-right">Trades</th>
                  <th className="p-2.5 text-right">Win rate</th>
                  <th className="p-2.5 text-right">Net</th>
                  <th className="p-2.5 text-right">R</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.monthly
                  .slice()
                  .reverse()
                  .map((m) => (
                    <tr key={m.date} className="border-b border-rule-soft last:border-b-0">
                      <td className="voice-title p-2.5 text-ink">{formatMonthKey(m.date)}</td>
                      <td className="meta tabular p-2.5 text-right normal-case tracking-normal text-muted">{m.trades}</td>
                      <td className="meta tabular p-2.5 text-right normal-case tracking-normal text-muted">
                        {formatPercent(m.wins + m.losses ? (m.wins / (m.wins + m.losses)) * 100 : null)}
                      </td>
                      <td className={`meta tabular p-2.5 text-right normal-case tracking-normal ${pnlClass(m.net)}`}>{formatMoney(m.net, currency)}</td>
                      <td className={`meta tabular p-2.5 text-right normal-case tracking-normal ${pnlClass(m.r ?? m.net)}`}>{formatR(m.r)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="container-page mt-12 grid gap-10 md:grid-cols-2">
        <div>
          <h2 className="label border-b border-ink pb-3 text-ink">{assetClass === "forex" ? "Session breakdown" : "Instrument breakdown"}</h2>
          <div className="mt-6">
            {assetClass === "forex" ? (
              <BarRows rows={snapshot.sessionRows} currency={currency} labelOf={(k) => SESSION_LABELS[k as keyof typeof SESSION_LABELS] ?? k} />
            ) : (
              <BarRows rows={snapshot.instrumentRows} currency={currency} />
            )}
          </div>
        </div>
        <div>
          <h2 className="label border-b border-ink pb-3 text-ink">Long vs. short</h2>
          <div className="mt-6">
            <StatGrid
              stats={[
                { label: "Long net", value: <span className={pnlClass(snapshot.longShort.long?.net)}>{formatMoney(snapshot.longShort.long?.net ?? null, currency)}</span>, sub: `${snapshot.longShort.long?.trades ?? 0} trades` },
                { label: "Short net", value: <span className={pnlClass(snapshot.longShort.short?.net)}>{formatMoney(snapshot.longShort.short?.net ?? null, currency)}</span>, sub: `${snapshot.longShort.short?.trades ?? 0} trades` },
              ]}
            />
          </div>
        </div>
      </section>

      {assetClass === "crypto" ? (
        <section className="container-page mt-12 grid gap-10 md:grid-cols-2">
          <div>
            <h2 className="label border-b border-ink pb-3 text-ink">Fees &amp; funding</h2>
            <div className="mt-6">
              <StatGrid
                stats={[
                  { label: "Fees paid", value: formatMoney(-(snapshot.summary?.commission ?? 0), currency, false) },
                  { label: "Funding", value: <span className={pnlClass(snapshot.summary?.financing)}>{formatMoney(snapshot.summary?.financing ?? null, currency)}</span> },
                ]}
              />
            </div>
          </div>
          <div>
            <h2 className="label border-b border-ink pb-3 text-ink">Holding time</h2>
            <div className="mt-6">
              <CountBarRows rows={snapshot.holdBuckets} />
            </div>
          </div>
        </section>
      ) : null}

      <section className="container-page mt-12">
        <div className="flex items-end justify-between gap-4 border-b border-ink pb-3">
          <h2 className="label text-ink">Recent trades</h2>
          <Link href={`/journal/${assetClass}/trades`} className="label link-underline text-ink-2 hover:text-ink">
            Full trade log →
          </Link>
        </div>
        <div className="mt-6">
          <TradeTable trades={snapshot.recentTrades} variant={assetClass} tradeHref={(slug) => `/journal/${assetClass}/trades/${slug}`} />
        </div>
      </section>

      <nav aria-label={`${label} journal pages`} className="container-page mt-12 flex flex-wrap gap-3 border-t border-ink pt-6">
        {[
          { href: `/journal/${assetClass}/trades`, label: "Trade log" },
          { href: `/journal/${assetClass}/calendar`, label: "Calendar" },
          { href: `/journal/${assetClass}/accounts`, label: "Accounts" },
        ].map((l) => (
          <Link key={l.href} href={l.href} className="label border border-rule-soft px-3 py-2 hover:border-ink">
            {l.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
