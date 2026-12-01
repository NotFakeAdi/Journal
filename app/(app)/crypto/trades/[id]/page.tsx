import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TradeForm } from "@/components/app/trades/trade-form";
import { tradeDetailToFormInitial } from "@/components/app/trades/trade-form-types";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { getTradeDetail } from "@/lib/journal/server/trades";
import { loadTradeOptions } from "@/lib/journal/server/trade-options";
import { getMediaByIds } from "@/lib/media/service";

export const metadata: Metadata = { title: "Edit crypto trade" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function EditCryptoTradePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Crypto" title="Edit crypto trade" />
      <Suspense fallback={<Bone className="h-96 w-full" />}>
        <Content params={params} />
      </Suspense>
    </div>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  await requireOwnerPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const detail = await getTradeDetail(id);
  if (!detail || detail.trade.assetClass !== "crypto") notFound();

  const [options, mediaMap] = await Promise.all([loadTradeOptions("crypto"), getMediaByIds(detail.media.map((m) => m.mediaId))]);

  return (
    <TradeForm
      assetClass="crypto"
      initial={tradeDetailToFormInitial(detail)}
      options={options}
      forexInstrument={null}
      initialMedia={[...mediaMap.values()]}
      initialPublication={detail.trade.publication}
    />
  );
}
