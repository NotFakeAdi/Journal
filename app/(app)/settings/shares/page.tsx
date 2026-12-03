import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareCreateForm } from "@/components/share/share-create-form";
import { ShareList } from "@/components/share/share-list";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listShares, shareResourceOptions } from "@/lib/share/service";

export const metadata: Metadata = { title: "Shares" };

export default function SharesSettingsPage() {
  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="Settings"
        title="Shares"
        description="Read-only links to one trade, review or report. Each has its own access code and shows only the categories you tick; guests see nothing else."
      />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const [options, shares] = await Promise.all([shareResourceOptions(), listShares()]);
  return (
    <div className="space-y-12">
      <Section title="New share">
        <ShareCreateForm options={options} />
      </Section>
      <Section title="All shares" description="Opened = successful code entries. Changing what a share shows applies on the guest's next page load. Revoking ends every guest session at once.">
        <ShareList shares={shares} />
      </Section>
    </div>
  );
}
