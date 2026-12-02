import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PanelSkeleton } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { DailyEditor } from "@/components/app/daily/daily-editor";
import { ASSET_CLASSES, ASSET_CLASS_LABELS } from "@/lib/journal/constants";
import { isDateKey } from "@/lib/journal/reports";
import { getDailyEditorData } from "@/lib/journal/server/daily";
import { journalToday } from "@/lib/journal/server/reviews";
import { getMediaByIds } from "@/lib/media/service";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Daily journal entry" };

export default function DailyEntryPage({ params }: PageProps<"/daily/[assetClass]/[date]">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Daily journal" title="Daily entry" />
      <Suspense fallback={<PanelSkeleton lines={8} />}>
        <Content params={params} />
      </Suspense>
    </div>
  );
}

async function Content({ params }: { params: PageProps<"/daily/[assetClass]/[date]">["params"] }) {
  await requireOwnerPage();
  const { assetClass, date } = await params;
  if (!(ASSET_CLASSES as readonly string[]).includes(assetClass) || !isDateKey(date)) notFound();
  const ac = assetClass as "forex" | "crypto";
  const [data, { today }] = await Promise.all([getDailyEditorData(ac, date), journalToday()]);
  const media = data.journal?.media.length ? [...(await getMediaByIds(data.journal.media)).values()] : [];

  return (
    <div className="space-y-6">
      <p className="label">
        {ASSET_CLASS_LABELS[ac]} · {date}
      </p>
      <DailyEditor assetClass={ac} date={date} data={data} media={media} today={today} />
    </div>
  );
}
