import type { Metadata } from "next";
import { Suspense } from "react";
import { LinkButton } from "@/components/ui/link-button";
import { TradeFilters, type TradeFiltersValue } from "@/components/app/trades/trade-filters";
import { TradeList } from "@/components/app/trades/trade-list";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { loadTradeOptions } from "@/lib/journal/server/trade-options";
import { listTrades, type TradeListFilter } from "@/lib/journal/server/trades";

export const metadata: Metadata = { title: "Crypto trades" };

const BASE = "/crypto/trades";

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function parse(sp: Record<string, string | string[] | undefined>): TradeFiltersValue & { page: number; marketType: string } {
  return {
    accountId: first(sp.accountId),
    direction: first(sp.direction),
    status: first(sp.status),
    publication: first(sp.publication),
    from: first(sp.from),
    to: first(sp.to),
    strategyId: first(sp.strategyId),
    tagId: first(sp.tagId),
    instrumentId: first(sp.instrumentId),
    q: first(sp.q),
    sort: first(sp.sort) || "date",
    marketType: first(sp.marketType),
    page: Number.parseInt(first(sp.page), 10) || 1,
  };
}

export default function CryptoTradesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Crypto"
        title="Crypto trades"
        description="Every logged crypto trade across your instruments and market types, with filters and running totals."
        actions={
          <LinkButton variant="primary" href={`${BASE}/new`}>
            + New trade
          </LinkButton>
        }
      />
      <Suspense fallback={<Skeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <Bone className="h-12 w-full" />
      <TableSkeleton rows={8} cols={7} />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwnerPage();
  const query = parse(await searchParams);
  const filter: TradeListFilter = {
    assetClass: "crypto",
    accountId: query.accountId || undefined,
    direction: (query.direction as TradeListFilter["direction"]) || undefined,
    status: (query.status as TradeListFilter["status"]) || undefined,
    publication: (query.publication as TradeListFilter["publication"]) || undefined,
    instrumentId: query.instrumentId || undefined,
    marketType: query.marketType || undefined,
    from: query.from || undefined,
    to: query.to || undefined,
    strategyId: query.strategyId || undefined,
    tagId: query.tagId || undefined,
    q: query.q || undefined,
    sort: (query.sort as TradeListFilter["sort"]) || "date",
    page: query.page,
  };
  const [result, options] = await Promise.all([listTrades(filter), loadTradeOptions("crypto")]);
  return (
    <>
      <TradeFilters
        basePath={BASE}
        value={query}
        accounts={options.accounts}
        strategies={options.strategies}
        mistakeTags={options.mistakeTags}
        instruments={options.instruments.map((i) => ({ id: i.id, symbol: i.symbol }))}
      />
      <TradeList assetClass="crypto" result={result} />
    </>
  );
}
