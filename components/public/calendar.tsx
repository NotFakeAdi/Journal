import Link from "next/link";
import { Suspense } from "react";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { CalendarMonth } from "@/components/journal/CalendarMonth";
import { formatMonthKey } from "@/components/journal/format";
import type { AssetClass } from "@/lib/journal/constants";
import { getPublicCalendarMonth, getPublicJournalSettings } from "@/lib/journal/server/public";

const LABEL: Record<AssetClass, string> = { forex: "Forex", crypto: "Crypto" };

function currentMonthKey(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}

/** `monthKey` ("YYYY-MM") shifted by `delta` whole calendar months. */
function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function MonthView({ assetClass, monthKey }: { assetClass: AssetClass; monthKey: string }) {
  const { days, monthsWithTrades } = await getPublicCalendarMonth(assetClass, monthKey);
  const settings = await getPublicJournalSettings();
  const prev = shiftMonth(monthKey, -1);
  const next = shiftMonth(monthKey, 1);
  return (
    <>
      <div className="mt-8 flex items-center justify-between gap-4">
        <Link href={`/journal/${assetClass}/calendar?month=${prev}`} className="label hover:text-accent">
          ← Previous month
        </Link>
        <h2 className="voice-title text-lg text-ink">{formatMonthKey(monthKey)}</h2>
        <Link href={`/journal/${assetClass}/calendar?month=${next}`} className="label hover:text-accent">
          Next month →
        </Link>
      </div>
      <div className="mt-6">
        <CalendarMonth
          monthKey={monthKey}
          days={days}
          currency={settings.reportingCurrency}
          tradesHref={(date) => `/journal/${assetClass}/trades?month=${date.slice(0, 7)}`}
        />
      </div>
      {monthsWithTrades.length ? (
        <p className="meta mt-4 normal-case tracking-normal text-muted">
          Months with published trades: {monthsWithTrades.slice(0, 24).map((m) => formatMonthKey(m)).join(", ")}.
        </p>
      ) : (
        <p className="meta mt-4 text-muted">No published trades yet.</p>
      )}
    </>
  );
}

async function CalendarPageBody({ assetClass, searchParams }: { assetClass: AssetClass; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const settings = await getPublicJournalSettings();
  const sp = await searchParams;
  const monthKey = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : currentMonthKey(settings.timeZone);

  return (
    <>
      <header className="container-page pt-7 md:pt-10">
        <Eyebrow>{LABEL[assetClass]} journal</Eyebrow>
        <h1 className="headline mt-4 text-[2.4rem] leading-[0.98] sm:text-5xl">Calendar</h1>
      </header>
      <div className="container-page">
        <Suspense fallback={<div className="mt-8 h-96 animate-pulse bg-paper-2/60" />}>
          <MonthView assetClass={assetClass} monthKey={monthKey} />
        </Suspense>
      </div>
    </>
  );
}

/** Reads the URL (search params), so it renders per request behind a boundary; the rest of the page is prerendered. */
export function CalendarPage(props: Parameters<typeof CalendarPageBody>[0]) {
  return (
    <Suspense fallback={<div className="container-page mt-10 h-96 animate-pulse bg-paper-2/60" />}>
      <CalendarPageBody {...props} />
    </Suspense>
  );
}
