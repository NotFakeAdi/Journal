import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountForm } from "@/components/app/accounts/account-form";
import { HeaderSkeleton, PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { getAccountDetail } from "@/lib/journal/server/accounts";
import { listFirms } from "@/lib/journal/server/firms";

export const metadata: Metadata = { title: "Edit trading account" };

export default function EditAccountPage({ params }: PageProps<"/accounts/[id]/edit">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Trading journal · Account management" title="Edit trading account" />
      <Suspense fallback={<EditAccountSkeleton />}>
        <EditAccount params={params} />
      </Suspense>
    </div>
  );
}

function EditAccountSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <HeaderSkeleton withActions={false} />
      <PanelSkeleton lines={6} />
    </div>
  );
}

async function EditAccount({ params }: { params: PageProps<"/accounts/[id]/edit">["params"] }) {
  await requireOwnerPage();
  const { id } = await params;
  const [detail, firms] = await Promise.all([getAccountDetail(id), listFirms()]);
  if (!detail) notFound();
  return <AccountForm mode="edit" initial={detail.account} firms={firms.map((f) => ({ id: f.id, name: f.name }))} templates={[]} />;
}
