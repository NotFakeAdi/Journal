"use client";

import { useRouter } from "next/navigation";
import { Segmented } from "@/components/motion";

export type CalendarView = "all" | "forex" | "crypto";

const OPTIONS = [
  { value: "all", label: "All" },
  { value: "forex", label: "Forex" },
  { value: "crypto", label: "Crypto" },
] as const;

/**
 * All/Forex/Crypto switch for /calendar: an animated `Segmented` control
 * that navigates on change — same `?view=` URLs a row of plain links used
 * to produce (still a normal, bookmarkable GET navigation; `day` and
 * `view` itself are dropped from the carried-over query so switching views
 * doesn't keep a stale day selected under the old view).
 */
export function CalendarViewSwitch({ view, searchParams }: { view: CalendarView; searchParams: Record<string, string | undefined> }) {
  const router = useRouter();
  const hrefFor = (v: CalendarView) => {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries(searchParams)) if (val !== undefined && val !== "" && k !== "view" && k !== "day") q.set(k, val);
    q.set("view", v);
    return `/calendar?${q.toString()}`;
  };
  return <Segmented label="Calendar view" value={view} options={OPTIONS} onChange={(v) => router.push(hrefFor(v))} />;
}
