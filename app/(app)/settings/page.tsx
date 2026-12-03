import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db, schema } from "@/db";
import { FxRatesManager } from "@/components/app/settings/fx-rates-manager";
import { SettingsForm } from "@/components/app/settings/settings-form";
import { MotionSetting } from "@/components/app/settings/motion-setting";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Journal settings" };

export default function JournalSettingsPage() {
  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Trading journal" title="Journal settings" description="Reporting currency, time zone, sessions and manual FX rates. Everything here is private." />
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
      <Section title="Appearance" description="How much Journal animates: page transitions, counting numbers, charts drawing in, and hover and press feedback.">
        <MotionSetting />
      </Section>
      <Section title="Journal settings">
        <SettingsForm settings={settings} />
      </Section>
      <Section title="Manual FX rates" description="Used only to combine Forex and Crypto totals into the reporting currency on the journal overview.">
        <FxRatesManager rates={rates} />
      </Section>
      <Section title="Access & sharing" description="Nothing is public by default. Grant access to the owner entrance or share one resource at a time.">
        <div className="flex flex-wrap gap-3">
          <Link href="/settings/access" className="border border-ink px-4 py-2 text-sm hover:bg-paper-2">
            Owner access →
          </Link>
          <Link href="/settings/shares" className="border border-ink px-4 py-2 text-sm hover:bg-paper-2">
            Guest shares →
          </Link>
        </div>
      </Section>
    </div>
  );
}
