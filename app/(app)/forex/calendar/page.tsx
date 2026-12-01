import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarPageBody, type CalendarSearchParams } from "@/components/app/calendar/calendar-page";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Forex calendar" };

export default function ForexCalendarPage({ searchParams }: PageProps<"/forex/calendar">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Forex" title="Calendar" description="Net P&L, trades and daily R by day. Click a day to see its trades." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/forex/calendar">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as CalendarSearchParams;
  return <CalendarPageBody assetClass="forex" searchParams={params} basePath="/forex/calendar" />;
}
