import Link from "next/link";
import { weekdayOf } from "@/lib/journal/calc/time";
import { formatMoney, pnlClass } from "./format";

export type CalendarDay = { date: string; net: number; trades: number; wins: number; losses: number; breakevens: number; r: number | null };

/**
 * Month grid (Monday-first) of published trades. Each day with trades links
 * to that day's slice of the trade log.
 */
export function CalendarMonth({
  monthKey,
  days,
  currency,
  tradesHref,
}: {
  monthKey: string;
  days: CalendarDay[];
  currency: string;
  tradesHref: (date: string) => string;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const first = `${monthKey}-01`;
  const [y, m] = monthKey.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const leading = weekdayOf(first);

  const cells: ({ date: string; day: number } | null)[] = Array.from({ length: leading }, () => null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ date: `${monthKey}-${String(d).padStart(2, "0")}`, day: d });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="border border-rule-soft">
      <div className="grid grid-cols-7 border-b border-rule-soft">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
          <div key={w} className="label border-r border-rule-soft p-2 text-center text-muted last:border-r-0">
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((cell, i) => {
          if (!cell) return <div key={`gap-${i}`} className="aspect-square border-b border-r border-rule-soft bg-paper-2/30 last:border-r-0" />;
          const day = byDate.get(cell.date);
          const content = (
            <div className="flex h-full flex-col gap-1 p-2">
              <span className="meta tabular normal-case tracking-normal text-muted">{cell.day}</span>
              {day ? (
                <>
                  <span className={`meta tabular normal-case tracking-normal text-[0.7rem] ${pnlClass(day.net)}`}>{formatMoney(day.net, currency)}</span>
                  <span className="meta normal-case tracking-normal text-[0.65rem] text-muted">
                    {day.trades} trade{day.trades === 1 ? "" : "s"}
                  </span>
                </>
              ) : null}
            </div>
          );
          return (
            <div key={cell.date} className="aspect-square border-b border-r border-rule-soft last:border-r-0">
              {day ? (
                <Link href={tradesHref(cell.date)} className="block h-full hover:bg-paper-2">
                  {content}
                </Link>
              ) : (
                content
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
