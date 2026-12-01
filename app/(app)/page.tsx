import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatNumber } from "@/components/ui/format";
import { Section } from "@/components/ui/section";
import { Bone, PanelSkeleton, StatStripSkeleton } from "@/components/ui/skeletons";
import { Stat, StatStrip } from "@/components/ui/stat";
import { Badge, EmptyState, Notice, PageHeader, Panel } from "@/components/ui/ui";
import { ASSET_CLASS_LABELS } from "@/lib/journal/constants";
import { loadJournalOverview } from "@/lib/journal/server/analytics";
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
  const overview = await loadJournalOverview();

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

  return (
    <div className="space-y-10">
      <div className="grid gap-8 lg:grid-cols-2">
        <DivisionCard label={ASSET_CLASS_LABELS.forex} href="/forex" summary={overview.forex.summary} trades={overview.forex.trades} />
        <DivisionCard label={ASSET_CLASS_LABELS.crypto} href="/crypto" summary={overview.crypto.summary} trades={overview.crypto.trades} />
      </div>

      <Section title="Combined overview" description="R is comparable across divisions; money is converted only where a manual rate exists.">
        <StatStrip cols={4}>
          <Stat label="Combined trades (R)" value={overview.combined.rTrades} />
          <Stat label="Total R" value={overview.combined.totalR ?? "—"} />
          <Stat label="Average R" value={overview.combined.averageR ?? "—"} />
          <Stat label={`Net, converted to ${overview.combined.converted?.currency ?? ""}`} value={overview.combined.converted?.total ?? "—"} />
        </StatStrip>
        <div className="mt-4 space-y-2">
          {overview.combined.netByCurrency.map((c) => (
            <p key={c.currency} className="text-sm">
              <span className="font-mono tabular">{formatNumber(c.amount)}</span> <span className="meta">{c.currency}</span>
            </p>
          ))}
          {overview.combined.converted ? <p className="text-[0.8125rem] text-muted">{overview.combined.converted.method}</p> : null}
          {overview.combined.converted?.missing.length ? (
            <Notice tone="warning">No manual rate for {overview.combined.converted.missing.join(", ")}. Add one in Journal settings to include it.</Notice>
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
                      <dd className="font-mono tabular">{formatNumber(e.costs)}</dd>
                    </div>
                    <div>
                      <dt className="meta">Cash in</dt>
                      <dd className="font-mono tabular">{formatNumber(e.cashIn)}</dd>
                    </div>
                    <div>
                      <dt className="meta">Net / ROI</dt>
                      <dd className={`font-mono tabular ${e.netCashFlow >= 0 ? "text-success" : "text-danger"}`}>
                        {formatNumber(e.netCashFlow)} {e.roi !== null ? `(${e.roi}%)` : ""}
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
                  {t.net === null ? "open" : `${formatNumber(t.net)} ${t.currency}`}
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

function DivisionCard({ label, href, summary, trades }: { label: string; href: string; summary: { currency: string; value: { net: number; winRate: number | null } }[]; trades: number }) {
  return (
    <Panel title={label} actions={<Link href={href} className="hover:underline hover:underline-offset-4">Open →</Link>}>
      {trades === 0 ? (
        <EmptyState title="No trades yet" action={<Link href={`${href}/trades/new`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">Add a trade</Link>} />
      ) : (
        <dl className="space-y-3">
          {summary.map((s) => (
            <div key={s.currency} className="flex items-center justify-between text-sm">
              <span className="meta">{s.currency}</span>
              <span className={`font-mono tabular ${s.value.net >= 0 ? "text-success" : "text-danger"}`}>
                {formatNumber(s.value.net)} {s.currency} · {s.value.winRate ?? "—"}% win
              </span>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}
