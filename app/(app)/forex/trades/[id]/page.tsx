import type { Metadata } from "next";
import { Suspense } from "react";
import { TradeDetailPage } from "@/components/app/trades/trade-detail-page";
import { Bone } from "@/components/ui/skeletons";

export const metadata: Metadata = { title: "Forex trade" };

export default function ForexTradePage({ params, searchParams }: PageProps<"/forex/trades/[id]">) {
  return (
    <Suspense fallback={<Bone className="h-96 w-full" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Pick<PageProps<"/forex/trades/[id]">, "params" | "searchParams">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <TradeDetailPage assetClass="forex" id={id} edit={sp.edit === "1"} />;
}
