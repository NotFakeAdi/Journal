import type { Metadata } from "next";
import { Suspense } from "react";
import { TradeForm } from "@/components/app/trades/trade-form";
import { blankTradeForm } from "@/components/app/trades/trade-form-types";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { loadTradeOptions } from "@/lib/journal/server/trade-options";

export const metadata: Metadata = { title: "New crypto trade" };

export default function NewCryptoTradePage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Crypto" title="Log a crypto trade" />
      <Suspense fallback={<Bone className="h-96 w-full" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const options = await loadTradeOptions("crypto");
  return (
    <TradeForm
      assetClass="crypto"
      initial={blankTradeForm(options.defaults.accountId ?? "", options.defaults.instrumentId ?? "")}
      options={options}
      initialMedia={[]}
      cancelHref="/trades"
    />
  );
}
