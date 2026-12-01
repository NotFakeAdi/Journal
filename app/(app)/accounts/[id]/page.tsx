import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountDashboard } from "@/components/app/accounts/account-dashboard";
import { HeaderSkeleton, PanelSkeleton, StatStripSkeleton } from "@/components/ui/skeletons";
import { requireOwnerPage } from "@/lib/auth/dal";
import { getAccountDetail } from "@/lib/journal/server/accounts";
import { listRuleTemplates } from "@/lib/journal/server/rule-templates";

export const metadata: Metadata = { title: "Trading account" };

export default function AccountDetailPage({ params }: PageProps<"/accounts/[id]">) {
  return (
    <Suspense fallback={<AccountSkeleton />}>
      <Account params={params} />
    </Suspense>
  );
}

function AccountSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <HeaderSkeleton />
      <StatStripSkeleton count={4} />
      <PanelSkeleton lines={6} />
      <PanelSkeleton lines={4} />
    </div>
  );
}

async function Account({ params }: { params: PageProps<"/accounts/[id]">["params"] }) {
  await requireOwnerPage();
  const { id } = await params;
  const [detail, templates] = await Promise.all([getAccountDetail(id), listRuleTemplates()]);
  if (!detail) notFound();
  return (
    <AccountDashboard
      detail={detail}
      preparedAt={new Date().toISOString()}
      templates={templates.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, firmId: t.firmId, assetClass: t.assetClass, rules: t.rules }))}
    />
  );
}
