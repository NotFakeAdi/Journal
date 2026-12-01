import Link from "next/link";
import { Suspense } from "react";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { Pagination, parsePage } from "@/components/ui/Pagination";
import { TradeTable } from "@/components/journal/TradeTable";
import { formatMonthKey } from "@/components/journal/format";
import type { AssetClass, Direction } from "@/lib/journal/constants";
import { getPublicTradeLog, getPublicTradeMonths } from "@/lib/journal/server/public";

const LABEL: Record<AssetClass, string> = { forex: "Forex", crypto: "Crypto" };

function makeHref(assetClass: AssetClass, page: number, month?: string, direction?: Direction) {
  const q = new URLSearchParams();
  if (month) q.set("month", month);
  if (direction) q.set("direction", direction);
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return s ? `/journal/${assetClass}/trades?${s}` : `/journal/${assetClass}/trades`;
}

async function Filters({ assetClass, month, direction }: { assetClass: AssetClass; month?: string; direction?: Direction }) {
  const months = await getPublicTradeMonths(assetClass);
  return (
    <nav aria-label="Filter trades" className="flex flex-wrap gap-2 border-b border-rule-soft pb-6">
      {(["long", "short"] as const).map((d) => (
        <Link
          key={d}
          href={direction === d ? makeHref(assetClass, 1, month) : makeHref(assetClass, 1, month, d)}
          aria-current={direction === d ? "page" : undefined}
          className={`label border px-3 py-2 capitalize ${direction === d ? "border-ink bg-ink text-paper" : "border-rule-soft hover:border-ink"}`}
        >
          {d}
        </Link>
      ))}
      {direction ? (
        <Link href={makeHref(assetClass, 1, month)} className="label border border-rule-soft px-3 py-2 hover:border-ink">
          Clear direction
        </Link>
      ) : null}
      <span aria-hidden className="mx-1 h-3 w-px self-center bg-rule-soft" />
      {months.slice(0, 18).map((m) => (
        <Link
          key={m}
          href={month === m ? makeHref(assetClass, 1, undefined, direction) : makeHref(assetClass, 1, m, direction)}
          aria-current={month === m ? "page" : undefined}
          className={`label border px-3 py-2 ${month === m ? "border-ink bg-ink text-paper" : "border-rule-soft hover:border-ink"}`}
        >
          {formatMonthKey(m)}
        </Link>
      ))}
    </nav>
  );
}

async function Log({ assetClass, page, month, direction }: { assetClass: AssetClass; page: number; month?: string; direction?: Direction }) {
  const { trades, pages } = await getPublicTradeLog(assetClass, page, { month, direction });
  return (
    <>
      <div className="mt-8">
        <TradeTable trades={trades} variant={assetClass} tradeHref={(slug) => `/journal/${assetClass}/trades/${slug}`} showAccount />
      </div>
      <Pagination page={page} pages={pages} makeHref={(p) => makeHref(assetClass, p, month, direction)} />
    </>
  );
}

async function TradesLogPageBody({
  assetClass,
  searchParams,
}: {
  assetClass: AssetClass;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const page = parsePage(sp.page);
  const month = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : undefined;
  const direction = sp.direction === "long" || sp.direction === "short" ? (sp.direction as Direction) : undefined;

  return (
    <>
      <header className="container-page pt-7 md:pt-10">
        <Eyebrow>{LABEL[assetClass]} journal</Eyebrow>
        <h1 className="headline mt-4 text-[2.4rem] leading-[0.98] sm:text-5xl">Trade log</h1>
      </header>
      <div className="container-page mt-8">
        <Suspense fallback={<div className="h-14 animate-pulse bg-paper-2/60" />}>
          <Filters assetClass={assetClass} month={month} direction={direction} />
        </Suspense>
        <Suspense fallback={<div className="mt-8 h-96 animate-pulse bg-paper-2/60" />}>
          <Log assetClass={assetClass} page={page} month={month} direction={direction} />
        </Suspense>
      </div>
    </>
  );
}

/** Reads the URL (search params), so it renders per request behind a boundary; the rest of the page is prerendered. */
export function TradesLogPage(props: Parameters<typeof TradesLogPageBody>[0]) {
  return (
    <Suspense fallback={<div className="container-page mt-10 h-96 animate-pulse bg-paper-2/60" />}>
      <TradesLogPageBody {...props} />
    </Suspense>
  );
}
