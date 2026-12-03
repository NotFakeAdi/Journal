import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatMoney } from "@/components/ui/format";
import { CountUpFigure } from "@/components/motion/count-up-figure";
import { Section } from "@/components/ui/section";
import { Bone, PanelSkeleton, StatStripSkeleton } from "@/components/ui/skeletons";
import { Stat, StatStrip } from "@/components/ui/stat";
import { Badge, EmptyState, Notice, PageHeader, Panel } from "@/components/ui/ui";
import { RuleProgress } from "@/components/journal/RuleProgress";
import { EquityCurveChart } from "@/components/app/analytics/charts";
import { ASSET_CLASS_LABELS } from "@/lib/journal/constants";
import { loadDivisionDashboard, loadJournalOverview, type DivisionDashboard } from "@/lib/journal/server/analytics";
import { getAccountDetail, listAccountsWithStats } from "@/lib/journal/server/accounts";
import { loadOpenPositions, type OpenPosition } from "@/lib/journal/server/positions";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { zonedParts } from "@/lib/journal/calc/time";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Trading journal" };

export default function JournalOverviewPage() {
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Trading journal" title="Journal overview" description="Forex and crypto trading, side by side, plus the prop-firm business numbers." />
      <Suspense fallback={<OverviewSkeleton />}>
        <Content />
      </Suspense>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <StatStripSkeleton count={4} />
      <div className="grid gap-8 lg:grid-cols-2">
        <PanelSkeleton lines={5} />
        <PanelSkeleton lines={5} />
      </div>
      <Bone className="h-48 w-full" />
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const [overview, forexDash, cryptoDash, activeAccounts, openPositions, settings] = await Promise.all([
    loadJournalOverview(),
    loadDivisionDashboard("forex"),
    loadDivisionDashboard("crypto"),
    listAccountsWithStats({ status: "active" }),
    loadOpenPositions(),
    loadJournalSettings(),
  ]);
  // "Today" in the journal's own time zone (Settings), not UTC.
  const today = zonedParts(new Date(), settings.timeZone).dateKey;
  const openCount = (asset: "forex" | "crypto") => openPositions.filter((p) => p.assetClass === asset).length;

  if (overview.isEmpty) {
    return (
      <EmptyState
        title="Your journal is empty"
        description="Add a prop-firm account for Forex or Crypto, then log or import your first trade."
        action={
          <div className="flex justify-center gap-3">
            <Link href="/accounts/new" className="border border-ink px-4 py-2 text-sm hover:bg-paper-2">
              Add an account
            </Link>
            <Link href="/import" className="border border-ink bg-ink px-4 py-2 text-sm text-paper hover:bg-ink-2">
              Import trades
            </Link>
          </div>
        }
      />
    );
  }

  const statusTotal = overview.accountCounts.reduce((s, c) => s + c.count, 0);
  const accountCards = await Promise.all(
    activeAccounts.slice(0, 8).map(async (a) => ({ account: a, detail: await getAccountDetail(a.id) })),
  );

  return (
    <div className="motion-list space-y-10">
      <div className="flex flex-wrap gap-2">
        <Link href="/forex/trades/new" className="border border-ink bg-ink px-3 py-1.5 text-sm text-paper hover:bg-ink-2">
          New Forex trade
        </Link>
        <Link href="/crypto/trades/new" className="border border-ink bg-ink px-3 py-1.5 text-sm text-paper hover:bg-ink-2">
          New Crypto trade
        </Link>
        <Link href={`/daily/forex/${today}`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          Today&apos;s Forex journal
        </Link>
        <Link href={`/daily/crypto/${today}`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          Today&apos;s Crypto journal
        </Link>
        <Link href="/reviews/new" className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          This week&apos;s review
        </Link>
      </div>

      {openPositions.length ? (
        <Section title={`Open positions (${openPositions.length})`} description="Running trades. They count toward P&L, win rate and R once they're closed.">
          <OpenPositionsTable positions={openPositions} />
        </Section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-2">
        <DivisionCard label={ASSET_CLASS_LABELS.forex} href="/forex" summary={overview.forex.summary} trades={overview.forex.trades} open={openCount("forex")} />
        <DivisionCard label={ASSET_CLASS_LABELS.crypto} href="/crypto" summary={overview.crypto.summary} trades={overview.crypto.trades} open={openCount("crypto")} />
      </div>

      <Section title="Today &amp; this week, at a glance">
        <div className="grid gap-6 sm:grid-cols-2">
          <GlanceCard label={ASSET_CLASS_LABELS.forex} dashboard={forexDash} open={openCount("forex")} />
          <GlanceCard label={ASSET_CLASS_LABELS.crypto} dashboard={cryptoDash} open={openCount("crypto")} />
        </div>
      </Section>

      <Section title="Equity curve (last 90 days)">
        <div className="grid gap-8 lg:grid-cols-2">
          {([forexDash, cryptoDash] as const).map((d) => (
            <div key={d.assetClass}>
              <p className="label mb-2 text-muted">{ASSET_CLASS_LABELS[d.assetClass]}</p>
              {d.equityCurve.length ? (
                d.equityCurve.map((c) => (
                  <div key={c.currency} className="mb-4">
                    <EquityCurveChart points={last90Days(c.points)} currency={c.currency} />
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted">No closed trades yet.</p>
              )}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Active accounts" description="Rule checks are estimates from closed trades and the readings you enter — intraday floating P&L isn't seen." action={<Link href="/accounts" className="hover:underline hover:underline-offset-4">Manage →</Link>}>
        {accountCards.length ? (
          <div className="space-y-6">
            {accountCards.map(({ account: a, detail }) => (
              <div key={a.id} className="border border-rule-soft p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Link href={`/accounts/${a.id}`} className="voice-title text-ink hover:underline">
                      {a.nickname}
                    </Link>
                    <Badge tone="neutral">{a.assetClass}</Badge>
                    {a.firmName ? <span className="meta text-muted">{a.firmName}</span> : null}
                  </div>
                  {a.currentPhaseName ? <span className="meta">{a.currentPhaseName}</span> : null}
                </div>
                {detail?.currentPhaseEvaluation ? (
                  detail.currentPhaseEvaluation.checks.length ? (
                    <RuleProgress evaluation={detail.currentPhaseEvaluation} />
                  ) : (
                    <p className="text-sm text-muted">No rules set for the current phase.</p>
                  )
                ) : (
                  <p className="text-sm text-muted">No active phase.</p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No active accounts.</p>
        )}
      </Section>

      <Section title="Combined overview" description="R is comparable across divisions; money is converted only where a manual rate exists.">
        <StatStrip cols={4}>
          <Stat label="Combined trades (R)" value={overview.combined.rTrades} />
          <Stat label="Total R" value={overview.combined.totalR ?? "—"} />
          <Stat label="Average R" value={overview.combined.averageR ?? "—"} />
          <Stat
            label={`Net, converted to ${overview.combined.converted?.currency ?? ""}`}
            value={overview.combined.converted && !overview.combined.converted.missing.length && overview.combined.converted.total !== null ? overview.combined.converted.total : "—"}
          />
        </StatStrip>
        <div className="mt-4 space-y-2">
          {overview.combined.netByCurrency.map((c) => (
            <p key={c.currency} className="text-sm">
              <span className="font-mono tabular">{formatMoney(c.amount)}</span> <span className="meta">{c.currency}</span>
            </p>
          ))}
          {overview.combined.converted ? <p className="text-[0.8125rem] text-muted">{overview.combined.converted.method}</p> : null}
          {overview.combined.converted?.missing.length ? (
            <Notice tone="warning">
              Not converted: {overview.combined.converted.missing.join(", ")} (no manual rate), so there is no combined figure. Each currency is listed above on its own. Add a rate in
              Journal settings to combine them.
            </Notice>
          ) : null}
        </div>
      </Section>

      <div className="grid gap-8 lg:grid-cols-2">
        <Section title="Accounts by status">
          <ul className="divide-y divide-rule-soft">
            {overview.accountCounts.map((c) => (
              <li key={c.status} className="flex items-center justify-between py-2 text-sm">
                <Badge tone="neutral">{c.status}</Badge>
                <span className="font-mono tabular">
                  {c.count} <span className="meta">of {statusTotal}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Prop-firm cash summary" description="From purchases, fees, resets and payouts. Read-only here.">
          {overview.economics.length ? (
            <ul className="space-y-3">
              {overview.economics.map((e) => (
                <li key={e.currency} className="border border-rule-soft p-3">
                  <p className="label">{e.currency}</p>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                    <div>
                      <dt className="meta">Costs</dt>
                      <dd className="font-mono tabular">{formatMoney(e.costs)}</dd>
                    </div>
                    <div>
                      <dt className="meta">Cash in</dt>
                      <dd className="font-mono tabular">{formatMoney(e.cashIn)}</dd>
                    </div>
                    <div>
                      <dt className="meta">Net / ROI</dt>
                      <dd className={`font-mono tabular ${e.netCashFlow >= 0 ? "text-success" : "text-danger"}`}>
                        {formatMoney(e.netCashFlow)} {e.roi !== null ? `(${e.roi}%)` : ""}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No purchases or payouts recorded yet.</p>
          )}
        </Section>
      </div>

      <Section title="Recent trades" action={<Link href="/forex/trades" className="hover:underline hover:underline-offset-4">Forex trades →</Link>}>
        {overview.recentTrades.length ? (
          <ul className="divide-y divide-rule-soft">
            {overview.recentTrades.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                <div className="flex items-center gap-2">
                  <Badge tone="neutral">{t.assetClass}</Badge>
                  <Link href={`/${t.assetClass}/trades/${t.id}`} className="hover:underline hover:underline-offset-4">
                    {t.instrument}
                  </Link>
                  <span className="meta">{t.tradeDate}</span>
                </div>
                <span className={`font-mono tabular ${t.net === null ? "text-muted" : t.net >= 0 ? "text-success" : "text-danger"}`}>
                  {t.net === null ? "open" : `${formatMoney(t.net)} ${t.currency}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No trades yet.</p>
        )}
      </Section>
    </div>
  );
}

function last90Days<T extends { at: string }>(points: T[]): T[] {
  const cutoff = Date.now() - 90 * 86_400_000;
  const kept = points.filter((p) => new Date(p.at).getTime() >= cutoff);
  return kept.length ? kept : points.slice(-1);
}

function GlanceCard({ label, dashboard, open }: { label: string; dashboard: DivisionDashboard; open: number }) {
  return (
    <div className="lift border border-rule-soft p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <p className="label text-muted">{label}</p>
        {open ? <p className="meta text-ink">{open} open now</p> : null}
      </div>
      <div className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <p className="meta">Today</p>
          <p className="mt-1 font-mono tabular text-ink">
            {dashboard.todayR.trades} closed · {dashboard.todayR.total === null ? "—R" : <CountUpFigure value={dashboard.todayR.total} kind="r" signed />}
          </p>
          {dashboard.today.map((t) => (
            <p key={t.currency} className={`font-mono tabular ${t.summary.net >= 0 ? "text-success" : "text-danger"}`}>
              <CountUpFigure value={t.summary.net} kind="money" signed /> {t.currency} · {t.summary.winRate ?? "—"}% win
            </p>
          ))}
        </div>
        <div>
          <p className="meta">This week</p>
          <p className="mt-1 font-mono tabular text-ink">
            {dashboard.thisWeekR.trades} closed · {dashboard.thisWeekR.total === null ? "—R" : <CountUpFigure value={dashboard.thisWeekR.total} kind="r" signed />}
          </p>
          {dashboard.thisWeek.map((t) => (
            <p key={t.currency} className={`font-mono tabular ${t.summary.net >= 0 ? "text-success" : "text-danger"}`}>
              <CountUpFigure value={t.summary.net} kind="money" signed /> {t.currency} · {t.summary.winRate ?? "—"}% win
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

function DivisionCard({
  label,
  href,
  summary,
  trades,
  open,
}: {
  label: string;
  href: string;
  summary: { currency: string; value: { net: number; winRate: number | null } }[];
  trades: number;
  open: number;
}) {
  return (
    <Panel title={label} actions={<Link href={href} className="hover:underline hover:underline-offset-4">Open →</Link>}>
      {trades === 0 && open > 0 ? (
        <div className="space-y-1 text-sm">
          <p className="text-ink">
            {open} open trade{open === 1 ? "" : "s"} running
          </p>
          <p className="text-muted">No closed trades yet. P&amp;L and win rate start once a trade closes.</p>
        </div>
      ) : trades === 0 ? (
        <EmptyState title="No trades yet" action={<Link href={`${href}/trades/new`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">Add a trade</Link>} />
      ) : (
        <dl className="space-y-3">
          {summary.map((s) => (
            <div key={s.currency} className="flex items-center justify-between text-sm">
              <span className="meta">{s.currency}</span>
              <span className={`font-mono tabular ${s.value.net >= 0 ? "text-success" : "text-danger"}`}>
                <CountUpFigure value={s.value.net} kind="money" signed /> {s.currency} · {s.value.winRate ?? "—"}% win
              </span>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

function trimNum(n: number, max = 8): string {
  return Number(n.toFixed(max)).toString();
}

function OpenPositionsTable({ positions }: { positions: OpenPosition[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[44rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-rule text-left">
            <th scope="col" className="label py-2 pr-3 font-normal text-muted">Instrument</th>
            <th scope="col" className="label py-2 pr-3 font-normal text-muted">Side</th>
            <th scope="col" className="label py-2 pr-3 text-right font-normal text-muted">Size</th>
            <th scope="col" className="label py-2 pr-3 text-right font-normal text-muted">Value</th>
            <th scope="col" className="label py-2 pr-3 text-right font-normal text-muted">Entry</th>
            <th scope="col" className="label py-2 pr-3 text-right font-normal text-muted">Stop / target</th>
            <th scope="col" className="label py-2 pr-3 text-right font-normal text-muted">Risk</th>
            <th scope="col" className="label py-2 font-normal text-muted">Account</th>
          </tr>
        </thead>
        <tbody className="motion-rows">
          {positions.map((p) => {
            const coins = p.assetClass === "crypto" && p.quantityUnit === "coins" && p.contractSize !== null && p.contractSize !== 1;
            const size =
              p.assetClass === "forex"
                ? `${trimNum(p.quantity)} lot${p.quantity === 1 ? "" : "s"}`
                : p.quantityUnit === "coins"
                  ? `${trimNum(coins ? p.quantity * (p.contractSize ?? 1) : p.quantity)} ${p.baseAsset}`
                  : `${trimNum(p.quantity)} ${p.quantityUnit}`;
            return (
              <tr key={p.id} className="border-b border-rule-soft">
                <td className="py-2 pr-3">
                  <Link href={`/${p.assetClass}/trades/${p.id}`} className="font-medium text-ink hover:underline hover:underline-offset-4">
                    {p.symbol}
                  </Link>
                  <span className="meta ml-2">{new Date(p.openedAt).toISOString().slice(0, 10)}</span>
                </td>
                <td className="py-2 pr-3 capitalize">
                  {p.direction}
                  {p.leverage ? <span className="meta ml-1">{trimNum(p.leverage, 2)}×</span> : null}
                </td>
                <td className="py-2 pr-3 text-right font-mono tabular">{size}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">{p.notional !== null ? `${formatMoney(p.notional)} ${p.quoteCurrency}` : "—"}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">{trimNum(p.entryPrice)}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">
                  {p.stopLoss !== null ? trimNum(p.stopLoss) : "—"} / {p.takeProfit !== null ? trimNum(p.takeProfit) : "—"}
                </td>
                <td className="py-2 pr-3 text-right font-mono tabular">
                  {p.initialRisk !== null ? `${formatMoney(p.initialRisk)} ${p.currency}` : "—"}
                  {p.riskPct !== null ? <span className="meta ml-1">{trimNum(p.riskPct, 2)}%</span> : null}
                </td>
                <td className="py-2 text-ink-2">{p.accountName}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

