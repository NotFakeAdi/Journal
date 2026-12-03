import Link from "next/link";
import { formatMoney } from "@/components/ui/format";
import { Badge, Panel } from "@/components/ui/ui";
import { WEEKDAY_LABELS } from "@/lib/journal/calc/time";
import { ASSET_CLASS_LABELS } from "@/lib/journal/constants";
import { loadCombinedCalendarMonth, loadCombinedDayDetail, type CalendarFilter } from "@/lib/journal/server/calendar";
import { loadFilterOptions } from "@/lib/journal/server/analytics";
import { JournalFilterBar } from "../analytics/filter-bar";
import type { CalendarSearchParams } from "./calendar-page";

function moneyRow(byCurrency: { currency: string; net: number }[]) {
  if (!byCurrency.length) return "—";
  return byCurrency.map((c) => `${c.net >= 0 ? "+" : ""}${formatMoney(c.net)} ${c.currency}`).join(" · ");
}

function cellTone(net: number): string {
  if (net > 0) return "text-success";
  if (net < 0) return "text-danger";
  return "text-ink-2";
}

/**
 * The combined Forex + Crypto month grid for /calendar's "All" view. Money
 * is kept split by currency (never summed across Forex and Crypto unless
 * they happen to share one) — only trade counts and R are blended.
 */
export async function CombinedCalendarPageBody({ searchParams, basePath }: { searchParams: CalendarSearchParams; basePath: string }) {
  const now = new Date();
  const year = Number(searchParams.year) || now.getUTCFullYear();
  const month = Number(searchParams.month) || now.getUTCMonth() + 1;
  const filter: CalendarFilter = { accountId: searchParams.accountId || undefined, firmId: searchParams.firmId || undefined, phaseId: searchParams.phaseId || undefined };

  const [calendar, options] = await Promise.all([loadCombinedCalendarMonth(year, month, filter), loadFilterOptions("all")]);
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  const linkFor = (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ year, month, ...searchParams, view: "all", ...params })) if (v !== undefined && v !== "") q.set(k, String(v));
    q.delete("day");
    if (params.day) q.set("day", String(params.day));
    return `${basePath}?${q.toString()}`;
  };

  return (
    <div className="motion-list space-y-6">
      <JournalFilterBar
        action={basePath}
        options={options}
        values={{ accountId: filter.accountId, firmId: filter.firmId, phaseId: filter.phaseId }}
        hidden={{ year: String(year), month: String(month), view: "all" }}
      />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href={linkFor({ year: prev.year, month: prev.month })} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
            ← Prev
          </Link>
          <p className="headline text-xl">{monthLabel}</p>
          <Link href={linkFor({ year: next.year, month: next.month })} className="border border-ink px-3 py-1.5 text-sm hover:bg-paper-2">
            Next →
          </Link>
        </div>
        <dl className="flex gap-5 text-sm">
          <div>
            <dt className="meta">Month net</dt>
            <dd className="font-mono tabular">{moneyRow(calendar.monthTotal.byCurrency)}</dd>
          </div>
          <div>
            <dt className="meta">Closed trades</dt>
            <dd className="font-mono tabular">{calendar.monthTotal.trades}</dd>
          </div>
          {calendar.monthTotal.open > 0 ? (
            <div>
              <dt className="meta">Open</dt>
              <dd className="font-mono tabular">{calendar.monthTotal.open}</dd>
            </div>
          ) : null}
          <div>
            <dt className="meta">W/L/BE</dt>
            <dd className="font-mono tabular">
              {calendar.monthTotal.wins}/{calendar.monthTotal.losses}/{calendar.monthTotal.breakevens}
            </dd>
          </div>
          <div>
            <dt className="meta">Avg R</dt>
            <dd className="font-mono tabular">{calendar.monthTotal.r ?? "—"}</dd>
          </div>
        </dl>
      </div>

      <div key={`${year}-${month}`} className="overflow-x-auto animate-[journal-page-in_0.22s_cubic-bezier(0.2,0.7,0.1,1)_both]">
        <table className="w-full min-w-[44rem] border-collapse text-sm">
          <thead>
            <tr>
              {WEEKDAY_LABELS.map((d) => (
                <th key={d} scope="col" className="label border-b border-ink pb-2 text-left font-semibold">
                  {d.slice(0, 3)}
                </th>
              ))}
              <th scope="col" className="label border-b border-ink pb-2 text-right font-semibold">
                Week
              </th>
            </tr>
          </thead>
          <tbody className="motion-rows">
            {calendar.weeks.map((week) => (
              <tr key={week.days[0].date} className="border-b border-rule-soft align-top">
                {week.days.map((day) => {
                  const net = day.byCurrency.reduce((s, c) => s + c.net, 0);
                  return (
                    <td key={day.date} className={`p-1 ${day.inMonth ? "" : "opacity-35"}`}>
                      <Link
                        href={linkFor({ day: day.date })}
                        aria-current={searchParams.day === day.date ? "page" : undefined}
                        className={`block h-20 border p-1.5 transition-[transform,background-color,border-color] duration-150 hover:border-ink ${searchParams.day === day.date ? "scale-[1.02] border-ink bg-paper-2" : "border-rule-soft"}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs text-muted">{Number(day.date.slice(8))}</span>
                          {day.hasJournal ? <span className="size-1.5 rounded-full bg-accent" title="Daily journal exists" /> : null}
                        </div>
                        {day.trades > 0 ? (
                          <>
                            <p className={`mt-1 truncate font-mono text-xs tabular ${cellTone(net)}`}>{moneyRow(day.byCurrency)}</p>
                            <p className="meta mt-0.5">
                              {day.trades} · {day.r ?? "—"}R
                            </p>
                          </>
                        ) : (
                          null
                        )}
                      {day.open > 0 ? <p className="meta mt-0.5" title="Open trades are shown here but not counted in P&L until they close.">{day.open} open</p> : null}
                      </Link>
                    </td>
                  );
                })}
                <td className="p-1.5 text-right align-middle">
                  {week.total.trades > 0 ? (
                    <>
                      <p className="font-mono text-xs tabular">{moneyRow(week.total.byCurrency)}</p>
                      <p className="meta">{week.total.trades} {week.total.trades === 1 ? "trade" : "trades"}</p>
                    </>
                  ) : null}
                  {week.total.open > 0 ? <p className="meta">{week.total.open} open</p> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {searchParams.day ? <CombinedDayPanel date={searchParams.day} filter={filter} /> : null}
    </div>
  );
}

async function CombinedDayPanel({ date, filter }: { date: string; filter: CalendarFilter }) {
  const detail = await loadCombinedDayDetail(date, filter);
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Panel
      title={label}
      actions={
        <div className="flex gap-2">
          {(["forex", "crypto"] as const).map((ac) => {
            const journal = detail.journals.find((j) => j.assetClass === ac);
            return (
              <Link key={ac} href={`/daily/${ac}/${date}`} className="label border border-ink px-2.5 py-1 text-ink hover:bg-ink hover:text-paper">
                {journal ? `Edit ${ASSET_CLASS_LABELS[ac]} journal` : `Add ${ASSET_CLASS_LABELS[ac]} journal`}
              </Link>
            );
          })}
        </div>
      }
    >
      {detail.trades.length ? (
        <ul className="divide-y divide-rule-soft">
          {detail.trades.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-4 py-2 text-sm">
              <div className="flex items-center gap-2">
                <Badge tone="neutral">{t.assetClass}</Badge>
                <Badge tone={t.direction === "long" ? "success" : "neutral"}>{t.direction}</Badge>
                <Link href={`/${t.assetClass}/trades/${t.id}`} className="hover:underline hover:underline-offset-4">
                  {t.instrument}
                </Link>
              </div>
              <span className={`font-mono tabular ${t.net === null ? "text-muted" : t.net >= 0 ? "text-success" : "text-danger"}`}>
                {t.net === null ? "open" : `${formatMoney(t.net)} ${t.currency}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No trades this day.</p>
      )}
    </Panel>
  );
}
