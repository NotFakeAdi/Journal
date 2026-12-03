import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountFilters } from "@/components/app/accounts/account-filters";
import { LinkButton } from "@/components/ui/link-button";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { Badge, EmptyState, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { ACCOUNT_STATUSES, ASSET_CLASS_LABELS, FUNDING_LABELS, fundingSource, type AccountStatus, type AssetClass } from "@/lib/journal/constants";
import { listAccountsWithStats } from "@/lib/journal/server/accounts";
import { listFirms } from "@/lib/journal/server/firms";

export const metadata: Metadata = { title: "Trading accounts" };

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

const STATUS_TONE: Record<AccountStatus, "neutral" | "success" | "published" | "archived" | "warning"> = {
  purchased: "neutral",
  active: "success",
  passed: "published",
  failed: "archived",
  funded: "success",
  breached: "archived",
  expired: "archived",
  suspended: "warning",
  cancelled: "neutral",
  archived: "archived",
};

export default function AccountsPage({ searchParams }: PageProps<"/accounts">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal · Account management"
        title="Trading accounts"
        description="Every challenge and funded account, compared side by side. Figures stay in each account's own currency."
        actions={
          <LinkButton variant="primary" href="/accounts/new">
            <span aria-hidden>+</span> New account
          </LinkButton>
        }
      />
      <Suspense fallback={<AccountsSkeleton />}>
        <Accounts searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function AccountsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Bone className="h-10 w-full max-w-2xl" />
      <TableSkeleton rows={8} cols={7} />
    </div>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/accounts">["searchParams"] }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const assetClass = first(sp.assetClass);
  const status = first(sp.status);
  const firmId = first(sp.firm);
  const filter = {
    assetClass: (["forex", "crypto"] as const).includes(assetClass as AssetClass) ? (assetClass as AssetClass) : undefined,
    status: (ACCOUNT_STATUSES as readonly string[]).includes(status) ? (status as AccountStatus) : undefined,
    firmId: firmId || undefined,
  };
  const [accounts, firms] = await Promise.all([listAccountsWithStats(filter), listFirms()]);

  return (
    <div className="space-y-6">
      <AccountFilters value={{ assetClass, status, firmId }} firms={firms.map((f) => ({ id: f.id, name: f.name }))} />
      {accounts.length === 0 ? (
        <EmptyState
          title="No accounts match"
          description="Adjust the filters, or open your first challenge or funded account."
          action={<LinkButton variant="primary" href="/accounts/new">Open an account</LinkButton>}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-y border-ink">
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Account</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Status</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Phase</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Starting</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Recorded</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Closed P&L</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Trades</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Win rate</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Profit factor</th>
              </tr>
            </thead>
            <tbody className="motion-rows">
              {accounts.map((a) => (
                <tr key={a.id} className="border-b border-rule-soft align-top hover:bg-paper-2">
                  <th scope="row" className="py-3 pr-4 font-normal">
                    <Link href={`/accounts/${a.id}`} className="font-serif text-base text-ink hover:underline hover:underline-offset-4">
                      {a.nickname}
                    </Link>
                    <p className="meta mt-0.5 normal-case">
                      <Badge tone={fundingSource(a.accountKind) === "prop" ? "scheduled" : "neutral"}>{FUNDING_LABELS[fundingSource(a.accountKind)]}</Badge>{" "}
                      {a.firmName ?? "No firm"} · {ASSET_CLASS_LABELS[a.assetClass]}
                    </p>
                  </th>
                  <td className="py-3 pr-4"><Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge></td>
                  <td className="py-3 pr-4 text-ink-2">{a.currentPhaseName ?? "—"}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">
                    {a.startingBalance.toFixed(2)} {a.currency}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink-2">
                    {a.recordedBalance === null ? "—" : `${a.recordedBalance.toFixed(2)} ${a.currency}`}
                  </td>
                  <td className={`py-3 pr-4 text-right font-mono tabular ${a.net >= 0 ? "text-success" : "text-danger"}`}>
                    {a.net.toFixed(2)} {a.currency}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">{a.trades}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">{a.winRate === null ? "—" : `${a.winRate}%`}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">{a.profitFactor === null ? "—" : a.profitFactor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
