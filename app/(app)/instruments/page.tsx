import type { Metadata } from "next";
import { Suspense } from "react";
import { InstrumentManager } from "@/components/app/config/instrument-manager";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { ensureEurUsdInstrument, listCryptoInstruments } from "@/lib/journal/server/instruments";

export const metadata: Metadata = { title: "Trading instruments" };

export default function InstrumentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Configuration" title="Trading instruments" description="EURUSD's spec, and every crypto instrument you trade." />
      <Suspense fallback={<Skeleton />}>
        <Content />
      </Suspense>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <Bone className="h-48 w-full" />
      <TableSkeleton rows={4} cols={5} />
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const [forex, crypto] = await Promise.all([ensureEurUsdInstrument(), listCryptoInstruments()]);
  return <InstrumentManager forex={forex} crypto={crypto} />;
}
