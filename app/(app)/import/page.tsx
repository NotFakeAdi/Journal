import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db, schema } from "@/db";
import { ImportHistory } from "@/components/app/import/import-history";
import { ImportWizard } from "@/components/app/import/import-wizard";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { listImportBatches } from "@/lib/journal/server/import";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Import trades" };

export default function ImportExportPage() {
  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Data" title="Import trades" description="Bring in trade history from a CSV export. Imported trades land in one batch you can remove later." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const [accounts, phases, batches] = await Promise.all([
    db().select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, assetClass: schema.tjAccounts.assetClass }).from(schema.tjAccounts),
    db().select({ id: schema.tjAccountPhases.id, name: schema.tjAccountPhases.name, accountId: schema.tjAccountPhases.accountId }).from(schema.tjAccountPhases),
    listImportBatches(),
  ]);

  return (
    <div className="space-y-10">
      <Section title="Import trades" description="CSV upload, read in your browser. Forex rows are matched to your active Forex pairs; anything else is listed as skipped.">
        <ImportWizard accounts={accounts} phases={phases} />
      </Section>

      <Section title="Import history">
        <ImportHistory batches={batches} />
      </Section>

      <p className="text-sm text-muted">
        Spreadsheet exports, the complete backup and restore are on{" "}
        <Link href="/export" className="text-ink underline underline-offset-4">
          Export &amp; backup
        </Link>
        .
      </p>
    </div>
  );
}
