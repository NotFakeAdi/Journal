import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TradeForm } from "@/components/app/trades/trade-form";
import { blankTradeForm } from "@/components/app/trades/trade-form-types";
import { Bone } from "@/components/ui/skeletons";
import { cn as cx } from "@/components/ui/format";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { loadTradeOptions } from "@/lib/journal/server/trade-options";

export const metadata: Metadata = { title: "Log a trade" };

/** Quick entry: pick Forex or Crypto, fill the essentials; the other sections are a click away. */
export default function NewTradePage({ searchParams }: PageProps<"/trades/new">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Trades" title="Log a trade" description="The essentials are open; strategy, psychology, screenshots and notes expand when you want them." />
      <Suspense fallback={<Bone className="h-96 w-full" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/trades/new">, "searchParams">) {
  await requireOwnerPage();
  const sp = await searchParams;
  const asset = sp.asset === "crypto" ? "crypto" : "forex";
  const options = await loadTradeOptions(asset);
  return (
    <div className="space-y-5">
      <nav aria-label="Asset class" className="inline-flex border border-ink">
        {(["forex", "crypto"] as const).map((a) => (
          <Link
            key={a}
            href={`/trades/new?asset=${a}`}
            aria-current={a === asset ? "page" : undefined}
            className={cx("px-4 py-2 text-sm font-medium transition-colors", a === asset ? "bg-ink text-paper" : "text-ink hover:bg-paper-2")}
          >
            {a === "forex" ? "Forex" : "Crypto"}
          </Link>
        ))}
      </nav>
      <TradeForm
        key={asset}
        assetClass={asset}
        initial={blankTradeForm(options.defaults.accountId ?? "", options.defaults.instrumentId ?? "")}
        options={options}
        initialMedia={[]}
        compact
        cancelHref="/trades"
      />
    </div>
  );
}
