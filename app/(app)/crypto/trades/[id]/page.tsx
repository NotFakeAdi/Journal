import type { Metadata } from "next";
import { Suspense } from "react";
import { TradeDetailPage } from "@/components/app/trades/trade-detail-page";
import { Bone } from "@/components/ui/skeletons";

export const metadata: Metadata = { title: "Crypto trade" };

export default function CryptoTradePage({ params, searchParams }: PageProps<"/crypto/trades/[id]">) {
  return (
    <Suspense fallback={<Bone className="h-96 w-full" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Pick<PageProps<"/crypto/trades/[id]">, "params" | "searchParams">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <TradeDetailPage assetClass="crypto" id={id} edit={sp.edit === "1"} />;
}
