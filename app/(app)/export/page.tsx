import type { Metadata } from "next";
import { Suspense } from "react";
import { RestorePanel } from "@/components/app/import/restore-panel";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Export & backup" };

const EXPORTS: { group: string; items: { href: string; label: string; note: string }[] }[] = [
  {
    group: "Trades",
    items: [
      { href: "/export/all-trades?format=csv", label: "All trades (CSV)", note: "Forex and crypto, every field incl. thesis, strategies and mistakes." },
      { href: "/export/all-trades?format=json", label: "All trades (JSON)", note: "The same rows as JSON." },
      { href: "/export/forex-trades?format=csv", label: "Forex trades (CSV)", note: "Every Forex pair." },
      { href: "/export/crypto-trades?format=csv", label: "Crypto trades (CSV)", note: "Every crypto instrument." },
    ],
  },
  {
    group: "Accounts & money",
    items: [
      { href: "/export/accounts?format=csv", label: "Accounts (CSV)", note: "One row per account with its firm and phases." },
      { href: "/export/transactions?format=csv", label: "Transactions (CSV)", note: "Purchases, fees, refunds and payouts." },
    ],
  },
  {
    group: "Journal",
    items: [
      { href: "/export/daily-journals?format=json", label: "Daily journals (JSON)", note: "Every daily entry." },
      { href: "/export/daily-journals?format=csv", label: "Daily journals (CSV)", note: "The same, as a spreadsheet." },
    ],
  },
];

export default function ExportPage() {
  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Data" title="Export & backup" description="Download your journal as spreadsheets or one complete backup, and restore a backup into an empty journal." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await requireOwnerPage();
  return (
    <div className="space-y-10">
      {EXPORTS.map((g) => (
        <Section key={g.group} title={g.group}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((e) => (
              <li key={e.href}>
                {/* Plain links: these are file downloads, not pages. */}
                <a href={e.href} className="block h-full border border-rule-soft px-3 py-2.5 transition-colors hover:border-ink">
                  <span className="block text-sm font-medium text-ink">{e.label}</span>
                  <span className="mt-0.5 block text-[0.8125rem] text-muted">{e.note}</span>
                </a>
              </li>
            ))}
          </ul>
        </Section>
      ))}
      <p className="meta normal-case">
        For one account or a date range, add <code>&amp;accountId=…</code> or <code>&amp;from=YYYY-MM-DD&amp;to=YYYY-MM-DD</code> to a trade export link.
      </p>

      <Section
        title="Complete backup"
        description="Everything needed to rebuild the journal: accounts, phases, snapshots, firms, rule templates, instruments, strategies, tags, trades with their details, fills, links and screenshot references, daily journals, reviews, transactions, FX rates, settings and import history. Never includes your access code, sessions or shares. Image files stay in storage; the backup holds their records."
      >
        <a href="/export/backup" className="inline-flex h-10 items-center border border-ink px-4 text-sm font-medium text-ink transition-colors hover:bg-ink hover:text-paper">
          Download complete JSON backup
        </a>
      </Section>

      <Section title="Restore from backup" description="Upload a backup to check it first; restoring only happens after you confirm.">
        <RestorePanel />
      </Section>
    </div>
  );
}
