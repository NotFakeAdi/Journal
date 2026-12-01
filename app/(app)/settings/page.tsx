import type { Metadata } from "next";
import { Suspense } from "react";
import { db, schema } from "@/db";
import { FxRatesManager } from "@/components/app/settings/fx-rates-manager";
import { SettingsForm } from "@/components/app/settings/settings-form";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Journal settings" };

export default function JournalSettingsPage() {
  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Trading journal" title="Journal settings" description="Public journal, reporting currency, time zone, sessions and manual FX rates." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  const [settings, rates] = await Promise.all([loadJournalSettings(), db().select().from(schema.tjFxRates).orderBy(schema.tjFxRates.fromCurrency, schema.tjFxRates.toCurrency, schema.tjFxRates.asOf)]);

  return (
    <div className="space-y-10">
      <Section title="Journal settings">
        <SettingsForm settings={settings} />
      </Section>
      <Section title="Manual FX rates" description="Used only to combine Forex and Crypto totals into the reporting currency on the journal overview.">
        <FxRatesManager rates={rates} />
      </Section>
    </div>
  );
}
