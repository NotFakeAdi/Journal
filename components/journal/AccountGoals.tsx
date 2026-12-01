"use client";

import { useEffect, useState, type ReactNode } from "react";
import { computeGoals, type GoalInputs } from "@/lib/journal/calc/goals";
import { formatMoney } from "./format";

/**
 * Goals overview for a prop-firm phase, laid out like a firm dashboard:
 * current equity against the target, the drawdown floor and today's
 * daily-loss floor, with a live countdown to the daily reset.
 *
 * "Now" is applied in the browser (after the first paint, which uses the
 * time the data was prepared), so cached pages never show yesterday's floor.
 */
export function AccountGoals({ inputs, preparedAt }: { inputs: GoalInputs; preparedAt: string }) {
  const [now, setNow] = useState(() => new Date(preparedAt));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);

  const g = computeGoals(inputs, now);
  const money = (n: number) => formatMoney(n, inputs.currency, false);

  return (
    <div>
      <div className="flex flex-wrap gap-px border border-rule-soft bg-rule-soft">
        {g.profitTarget ? (
          <GoalCell title="Profit target">
            <Line dot="bg-ink" label="Current equity" value={money(g.equity)} />
            <Line dot="bg-success" label="Target equity" value={money(g.profitTarget.limit)} tone="text-success" />
            <Bar pct={g.profitTarget.progressPct} tone="bg-success" label={g.profitTarget.reached ? "Target reached" : `${g.profitTarget.progressPct}% of the way`} />
          </GoalCell>
        ) : null}
        {g.maxDrawdown ? (
          <GoalCell title="Maximum drawdown" sub={g.maxDrawdown.mode === "static" ? "Static" : g.maxDrawdown.mode === "trailing" ? "Trailing" : "End-of-day trailing"}>
            <Line dot="bg-ink" label="Current equity" value={money(g.equity)} />
            <Line dot="bg-danger" label="Equity limit" value={money(g.maxDrawdown.limit)} tone="text-danger" />
            <Bar
              pct={g.maxDrawdown.progressPct}
              tone={g.maxDrawdown.breached ? "bg-danger" : "bg-ink"}
              label={g.maxDrawdown.breached ? "Limit reached" : `${money(g.equity - g.maxDrawdown.limit)} of room`}
            />
          </GoalCell>
        ) : null}
        {g.dailyLoss ? (
          <GoalCell title="Maximum daily loss" sub={`Prior-day balance ${money(g.dailyLoss.priorDayBalance)}`} aside={<Countdown ms={g.resetInMs} />}>
            <Line dot="bg-ink" label="Current equity" value={money(g.equity)} />
            <Line dot="bg-danger" label="Equity limit" value={money(g.dailyLoss.limit)} tone="text-danger" />
            <Bar
              pct={g.dailyLoss.progressPct}
              tone={g.dailyLoss.breached ? "bg-danger" : "bg-ink"}
              label={g.dailyLoss.breached ? "Limit reached today" : `${money(g.equity - g.dailyLoss.limit)} of room today`}
            />
          </GoalCell>
        ) : null}
      </div>
      <p className="meta mt-3 normal-case tracking-normal text-muted">
        {g.equitySource === "reading" && inputs.reading
          ? `Equity from the reading of ${new Date(inputs.reading.takenAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`
          : "Equity from closed trades."}{" "}
        Day resets at {inputs.resetTime} {inputs.timeZone}. Estimates: floating P&amp;L inside a trade isn’t seen.
      </p>
    </div>
  );
}

function GoalCell({ title, sub, aside, children }: { title: string; sub?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 grow basis-full flex-col bg-paper p-5 md:basis-[calc(33.333%-1px)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="voice-title text-ink">{title}</h3>
          {sub ? <p className="meta mt-1 normal-case tracking-normal text-muted">{sub}</p> : null}
        </div>
        {aside}
      </div>
      <div className="mt-4 flex-1 space-y-3 bg-paper-2 p-4">{children}</div>
    </section>
  );
}

function Line({ dot, label, value, tone = "text-ink" }: { dot: string; label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${dot}`} />
      <div>
        <p className="text-[0.8125rem] text-ink-2">{label}</p>
        <p className={`meta tabular text-lg normal-case tracking-normal ${tone}`}>{value}</p>
      </div>
    </div>
  );
}

function Bar({ pct, tone, label }: { pct: number; tone: string; label: string }) {
  return (
    <div className="pt-1">
      <div className="h-1 w-full bg-rule-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="meta mt-1.5 normal-case tracking-normal text-muted">{label}</p>
    </div>
  );
}

function Countdown({ ms }: { ms: number }) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const parts = [
    { v: Math.floor(total / 3600), l: "Hours" },
    { v: Math.floor((total % 3600) / 60), l: "Mins" },
    { v: total % 60, l: "Secs" },
  ];
  return (
    <div className="flex gap-1.5" aria-label={`Resets in ${parts[0].v} hours ${parts[1].v} minutes`}>
      {parts.map((p) => (
        <div key={p.l} className="text-center">
          <span className="meta tabular block min-w-10 border border-rule-soft bg-paper-2 px-1.5 py-1 text-base normal-case tracking-normal text-ink">
            {String(p.v).padStart(2, "0")}
          </span>
          <span className="label mt-1 block text-[0.625rem] text-muted">{p.l}</span>
        </div>
      ))}
    </div>
  );
}
