import type { Metadata } from "next";
import { Suspense } from "react";
import { TradeFilters, type TradeFiltersValue } from "@/components/app/trades/trade-filters";
import { TradeList } from "@/components/app/trades/trade-list";
import { LinkButton } from "@/components/ui/link-button";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { EmptyState, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { ASSET_CLASSES, DIRECTIONS, TRADE_STATUSES, type AssetClass } from "@/lib/journal/constants";
import { loadTradeFilterOptions } from "@/lib/journal/server/trade-options";
import { listTrades, loadTradeLabels, type TradeListFilter } from "@/lib/journal/server/trades";

export const metadata: Metadata = { title: "Trades" };

const BASE = "/trades";
const SORTS = ["date", "net", "r", "instrument", "account"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const oneOf = <T extends string>(v: string, list: readonly T[]): T | "" => ((list as readonly string[]).includes(v) ? (v as T) : "");
const uuid = (v: string) => (UUID.test(v) ? v : "");
const date = (v: string) => (DATE.test(v) ? v : "");

/** Search params → a validated filter (anything malformed is ignored, never passed to SQL). */
function parse(sp: SP): TradeFiltersValue & { page: number } {
  return {
    assetClass: oneOf(first(sp.assetClass), ASSET_CLASSES),
    accountId: uuid(first(sp.accountId)),
    instrumentId: uuid(first(sp.instrumentId)),
    direction: oneOf(first(sp.direction), DIRECTIONS),
    status: oneOf(first(sp.status), TRADE_STATUSES),
    from: date(first(sp.from)),
    to: date(first(sp.to)),
    strategyId: uuid(first(sp.strategyId)),
    tagId: uuid(first(sp.tagId)),
    q: first(sp.q).slice(0, 100),
    sort: oneOf(first(sp.sort), SORTS) || "date",
    dir: first(sp.dir) === "asc" ? "asc" : "desc",
    page: Math.min(10_000, Math.max(1, Number.parseInt(first(sp.page), 10) || 1)),
  };
}

export default function TradesPage({ searchParams }: PageProps<"/trades">) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Journal"
        title="Trades"
        description="Every Forex and crypto trade in one history. Filter, open, duplicate, or tick two to compare."
        actions={
          <>
            <LinkButton variant="secondary" href="/trades/new?asset=crypto">
              + Crypto trade
            </LinkButton>
            <LinkButton variant="primary" href="/trades/new?asset=forex">
              + Forex trade
            </LinkButton>
          </>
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
      <Bone className="h-24 w-full" />
      <TableSkeleton rows={10} cols={8} />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: Promise<SP> }) {
  await requireOwnerPage();
  const query = parse(await searchParams);
  const filter: TradeListFilter = {
    assetClass: (query.assetClass as AssetClass) || undefined,
    accountId: query.accountId || undefined,
    instrumentId: query.instrumentId || undefined,
    direction: (query.direction as TradeListFilter["direction"]) || undefined,
    status: (query.status as TradeListFilter["status"]) || undefined,
    from: query.from || undefined,
    to: query.to || undefined,
    strategyId: query.strategyId || undefined,
    tagId: query.tagId || undefined,
    q: query.q || undefined,
    sort: query.sort as TradeListFilter["sort"],
    sortDir: query.dir as "asc" | "desc",
    page: query.page,
    pageSize: 50,
  };
  const [result, options] = await Promise.all([listTrades(filter), loadTradeFilterOptions()]);
  const labels = await loadTradeLabels(result.items.map((t) => t.id));

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v && k !== "page" && !(k === "sort" && v === "date") && !(k === "dir" && v === "desc")) params.set(k, String(v));
  const pageBase = params.toString() ? `${BASE}?${params}` : BASE;

  if (!result.total && !options.accounts.length) {
    return (
      <EmptyState
        title="No trades yet"
        description="Add an account first, then log your first trade — or import your broker's history."
        action={
          <div className="flex gap-2">
            <LinkButton variant="primary" href="/accounts/new">
              Add an account
            </LinkButton>
            <LinkButton variant="secondary" href="/import">
              Import trades
            </LinkButton>
          </div>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <TradeFilters
        basePath={BASE}
        value={query}
        accounts={options.accounts}
        instruments={options.instruments}
        strategies={options.strategies}
        mistakeTags={options.mistakeTags}
        showAssetClass
      />
      <TradeList result={result} labels={labels} pageBase={pageBase} />
    </div>
  );
}
