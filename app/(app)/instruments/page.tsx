import type { Metadata } from "next";
import { Suspense } from "react";
import { InstrumentManager } from "@/components/app/config/instrument-manager";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { ensureEurUsdInstrument, listCryptoInstruments, listForexInstruments } from "@/lib/journal/server/instruments";

export const metadata: Metadata = { title: "Trading instruments" };

export default function InstrumentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Configuration" title="Trading instruments" description="Every Forex pair and crypto instrument you trade, with the specs the calculations use." />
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
  let forex = await listForexInstruments();
  // A brand-new journal gets its seeded default pair back; a pair you deleted on purpose stays deleted once others exist.
  if (!forex.length) forex = [await ensureEurUsdInstrument()];
  const crypto = await listCryptoInstruments();
  return <InstrumentManager forex={forex} crypto={crypto} />;
}
