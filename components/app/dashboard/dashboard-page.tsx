import Link from "next/link";
import { formatNumber } from "@/components/ui/format";
import { Section } from "@/components/ui/section";
import { Badge, EmptyState } from "@/components/ui/ui";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/lib/journal/constants";
import { loadDivisionDashboard } from "@/lib/journal/server/analytics";
import { EquityCurveChart, NetBarChart } from "../analytics/charts";
import { CoreStatsGrid } from "../analytics/blocks";

export async function DashboardPageBody({ assetClass }: { assetClass: AssetClass }) {
  const data = await loadDivisionDashboard(assetClass);
  const base = `/${assetClass}`;
  const label = ASSET_CLASS_LABELS[assetClass];

  if (!data.summary.length && !data.activeAccounts.length) {
    return (
      <EmptyState
        title={`No ${label} activity yet`}
        description="Add a trading account, then log or import your first trade to see stats here."
        action={
          <div className="flex justify-center gap-3">
            <Link href={`/accounts/new?assetClass=${assetClass}`} className="border border-ink px-4 py-2 text-sm hover:bg-paper-2">
              Add an account
            </Link>
            <Link href={`${base}/trades/new`} className="border border-ink bg-ink px-4 py-2 text-sm text-paper hover:bg-ink-2">
              Add a trade
            </Link>
          </div>
        }
      />
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap gap-2">
        <Link href={`${base}/calendar`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          Calendar
        </Link>
        <Link href={`${base}/analytics`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          Analytics
        </Link>
        <Link href={`${base}/trades`} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          All trades
        </Link>
        <Link href="/import" className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
          Import
        </Link>
      </div>

      {data.summary.map((s) => (
        <Section key={s.currency} title={`Key stats${data.summary.length > 1 ? ` · ${s.currency}` : ""}`}>
          <CoreStatsGrid summary={s.value} currency={s.currency} />
        </Section>
      ))}

      {data.equityCurve.map((c) => (
        <Section key={c.currency} title={`Equity curve${data.equityCurve.length > 1 ? ` · ${c.currency}` : ""}`}>
          <EquityCurveChart points={c.points} currency={c.currency} />
        </Section>
      ))}

      {data.thisMonthByDay.map((m) => (
        <Section key={m.currency} title={`This month by day${data.thisMonthByDay.length > 1 ? ` · ${m.currency}` : ""}`}>
          <NetBarChart rows={m.days.map((d) => ({ label: d.date.slice(8), net: d.net }))} currency={m.currency} />
        </Section>
      ))}

      <div className="grid gap-8 lg:grid-cols-2">
        <Section title="Recent trades" action={<Link href={`${base}/trades`} className="hover:underline hover:underline-offset-4">All trades →</Link>}>
          {data.recentTrades.length ? (
            <ul className="divide-y divide-rule-soft">
              {data.recentTrades.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <Badge tone={t.direction === "long" ? "success" : "neutral"}>{t.direction}</Badge>
                    <Link href={`${base}/trades/${t.id}`} className="hover:underline hover:underline-offset-4">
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

        <Section title="Active accounts" action={<Link href="/accounts" className="hover:underline hover:underline-offset-4">Manage →</Link>}>
          {data.activeAccounts.length ? (
            <ul className="divide-y divide-rule-soft">
              {data.activeAccounts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <div>
                    <Link href={`/accounts/${a.id}`} className="hover:underline hover:underline-offset-4">
                      {a.nickname}
                    </Link>
                    <span className="meta ml-2">{a.firmName ?? "Personal"}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {a.currentPhase ? <span className="meta">{a.currentPhase}</span> : null}
                    <Badge tone={a.status === "funded" ? "success" : "neutral"}>{a.status}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No active accounts.</p>
          )}
        </Section>
      </div>
    </div>
  );
}
