import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CalendarPageBody, type CalendarSearchParams } from "@/components/app/calendar/calendar-page";
import { CombinedCalendarPageBody } from "@/components/app/calendar/combined-calendar";
import { Bone } from "@/components/ui/skeletons";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Calendar" };

type View = "all" | "forex" | "crypto";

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

function ViewSwitch({ view, searchParams }: { view: View; searchParams: Record<string, string | undefined> }) {
  const items: { key: View; label: string }[] = [
    { key: "all", label: "All" },
    { key: "forex", label: "Forex" },
    { key: "crypto", label: "Crypto" },
  ];
  const hrefFor = (v: View) => {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries(searchParams)) if (val !== undefined && val !== "" && k !== "view" && k !== "day") q.set(k, val);
    q.set("view", v);
    return `/calendar?${q.toString()}`;
  };
  return (
    <nav aria-label="Calendar view" className="flex gap-2">
      {items.map((it) => (
        <Link
          key={it.key}
          href={hrefFor(it.key)}
          aria-current={view === it.key ? "page" : undefined}
          className={`label border px-3 py-1.5 ${view === it.key ? "border-ink bg-ink text-paper" : "border-rule-soft hover:border-ink"}`}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/calendar">["searchParams"] }) {
  await requireOwnerPage();
  const params = (await searchParams) as CalendarSearchParams & { view?: string };
  const view: View = params.view === "forex" || params.view === "crypto" ? params.view : "all";

  return (
    <div className="space-y-4">
      <ViewSwitch view={view} searchParams={params as Record<string, string | undefined>} />
      {view === "all" ? (
        <CombinedCalendarPageBody searchParams={params} basePath="/calendar" />
      ) : (
        <CalendarPageBody assetClass={view} searchParams={params} basePath="/calendar" />
      )}
    </div>
  );
}
