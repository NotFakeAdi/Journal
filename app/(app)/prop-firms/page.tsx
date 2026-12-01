import type { Metadata } from "next";
import { Suspense } from "react";
import { FirmManager } from "@/components/app/accounts/firm-manager";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listFirms } from "@/lib/journal/server/firms";

export const metadata: Metadata = { title: "Prop firms" };

export default function PropFirmsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal · Account management"
        title="Prop firms"
        description="The challenge providers behind your accounts. Accounts reference a firm by id, so renaming one here never rewrites history."
      />
      <Suspense fallback={<FirmsSkeleton />}>
        <Firms />
      </Suspense>
    </div>
  );
}

function FirmsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <div className="flex items-center justify-between">
        <Bone className="h-3 w-40" />
        <Bone className="h-10 w-32" />
      </div>
      <TableSkeleton rows={5} cols={4} />
    </div>
  );
}

async function Firms() {
  await requireOwnerPage();
  const firms = await listFirms();
  return <FirmManager firms={firms} />;
}
