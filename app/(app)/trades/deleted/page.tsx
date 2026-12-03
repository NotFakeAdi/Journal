import type { Metadata } from "next";
import { Suspense } from "react";
import { DeletedTradesList } from "@/components/app/trades/deleted-trades";
import { LinkButton } from "@/components/ui/link-button";
import { TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listDeletedTrades } from "@/lib/journal/server/trades";

export const metadata: Metadata = { title: "Recently deleted trades" };

export default function DeletedTradesPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trades"
        title="Recently deleted"
        description="Deleted trades wait here, out of every list, statistic and export, until you restore them or delete them permanently."
        actions={
          <LinkButton size="sm" variant="ghost" href="/trades">
            ← All trades
          </LinkButton>
        }
      />
      <Suspense fallback={<TableSkeleton rows={6} cols={6} />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const rows = await listDeletedTrades();
  return <DeletedTradesList rows={rows.map((r) => ({ ...r, deletedAt: r.deletedAt.toISOString() }))} />;
}
