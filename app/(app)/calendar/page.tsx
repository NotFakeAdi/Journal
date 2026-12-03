import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarPageBody, type CalendarSearchParams } from "@/components/app/calendar/calendar-page";
import { CombinedCalendarPageBody } from "@/components/app/calendar/combined-calendar";
import { CalendarViewSwitch, type CalendarView } from "@/components/app/calendar/view-switch";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Journal" title="Calendar" description="Net P&L, trades and daily R by day. Click a day to see its trades." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/calendar">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as CalendarSearchParams & { view?: string };
  const view: CalendarView = params.view === "forex" || params.view === "crypto" ? params.view : "all";

  return (
    <div className="space-y-4">
      <CalendarViewSwitch view={view} searchParams={params as Record<string, string | undefined>} />
      {view === "all" ? (
        <CombinedCalendarPageBody searchParams={params} basePath="/calendar" />
      ) : (
        <CalendarPageBody assetClass={view} searchParams={params} basePath="/calendar" />
      )}
    </div>
  );
}
