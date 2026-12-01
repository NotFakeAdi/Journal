import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountForm } from "@/components/app/accounts/account-form";
import { HeaderSkeleton, PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listFirms } from "@/lib/journal/server/firms";
import { listRuleTemplates } from "@/lib/journal/server/rule-templates";

export const metadata: Metadata = { title: "New trading account" };

export default function NewAccountPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal · Account management"
        title="New trading account"
        description="Open a challenge or funded account. Phases are prefilled from the challenge type and can be renamed, reordered or started from a saved rule template."
      />
      <Suspense fallback={<NewAccountSkeleton />}>
        <NewAccount />
      </Suspense>
    </div>
  );
}

function NewAccountSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <HeaderSkeleton withActions={false} />
      <PanelSkeleton lines={6} />
      <PanelSkeleton lines={4} />
    </div>
  );
}

async function NewAccount() {
  await requireOwnerPage();
  const [firms, templates] = await Promise.all([listFirms(), listRuleTemplates()]);
  return (
    <AccountForm
      mode="create"
      firms={firms.filter((f) => f.active).map((f) => ({ id: f.id, name: f.name }))}
      templates={templates.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, firmId: t.firmId, assetClass: t.assetClass, rules: t.rules }))}
    />
  );
}
