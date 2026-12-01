import type { Metadata } from "next";
import { Suspense } from "react";
import { RuleTemplateManager } from "@/components/app/accounts/rule-template-manager";
import { Bone, TableSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listFirms } from "@/lib/journal/server/firms";
import { listRuleTemplates } from "@/lib/journal/server/rule-templates";

export const metadata: Metadata = { title: "Account rules" };

export default function RulesPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Trading journal · Account management"
        title="Account rules"
        description="Reusable rule sets for a firm's challenges. A template is copied into a phase when the phase is created — later edits to the template never change that phase."
      />
      <Suspense fallback={<RulesSkeleton />}>
        <Rules />
      </Suspense>
    </div>
  );
}

function RulesSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <div className="flex items-center justify-between">
        <Bone className="h-3 w-40" />
        <Bone className="h-10 w-36" />
      </div>
      <TableSkeleton rows={4} cols={3} />
    </div>
  );
}

async function Rules() {
  await requireOwnerPage();
  const [templates, firms] = await Promise.all([listRuleTemplates(), listFirms()]);
  return <RuleTemplateManager templates={templates} firms={firms.map((f) => ({ id: f.id, name: f.name }))} />;
}
