import { Button, Select } from "@/components/ui/ui";
import { FOREX_SESSIONS, SESSION_LABELS, TIMEFRAMES } from "@/lib/journal/constants";
import type { FilterOptions } from "@/lib/journal/server/analytics";
import { ContextFilters } from "./filter-bar";

export type UnifiedAnalyticsValues = {
  assetClass?: string;
  preset?: string;
  from?: string;
  to?: string;
  last100?: string;
  accountId?: string;
  firmId?: string;
  phaseId?: string;
  direction?: string;
  strategyId?: string;
  setupId?: string;
  instrumentId?: string;
  session?: string;
  timeframe?: string;
  entryModel?: string;
  confluence?: string;
};

/**
 * The /analytics filter bar: asset class, period preset (with a custom date
 * range and a "last 100 trades" option), then the usual account/phase/
 * strategy/setup/instrument/session/timeframe/direction narrowing. One plain
 * GET form — the browser rewrites the URL, Suspense gives the smooth
 * transition, no client JS needed.
 */
export function UnifiedFilterBar({
  action,
  options,
  values,
  eligibleTrades,
}: {
  action: string;
  options: FilterOptions;
  values: UnifiedAnalyticsValues;
  /** Eligible trades under every filter except the date range — decides whether "last 100" can be picked. */
  eligibleTrades: number;
}) {
  const strategies = options.strategies.filter((s) => s.kind !== "setup");
  const setups = options.strategies.filter((s) => s.kind === "setup");
  const phases = values.accountId ? options.phases.filter((p) => p.accountId === values.accountId) : options.phases;
  const preset = values.preset || "all";
  const canLast100 = eligibleTrades >= 100;

  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-3 border border-rule-soft bg-paper-2 p-3">
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Asset class</span>
        <Select name="assetClass" defaultValue={values.assetClass ?? "all"} className="h-9 w-32">
          <option value="all">Forex &amp; Crypto</option>
          <option value="forex">Forex</option>
          <option value="crypto">Crypto</option>
        </Select>
      </label>

      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Period</span>
        <Select name="preset" defaultValue={preset} className="h-9 w-36">
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="180">Last 180 days</option>
          <option value="365">Last 365 days</option>
          <option value="all">All time</option>
          <option value="custom">Custom range</option>
        </Select>
      </label>

      {preset === "custom" ? (
        <>
          <label className="flex flex-col gap-1 text-xs">
            <span className="meta">From</span>
            <input type="date" name="from" defaultValue={values.from} className="h-9 border border-rule-soft bg-paper px-2 text-sm" />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="meta">To</span>
            <input type="date" name="to" defaultValue={values.to} className="h-9 border border-rule-soft bg-paper px-2 text-sm" />
          </label>
        </>
      ) : null}

      <label className={`flex flex-col gap-1 text-xs ${canLast100 ? "" : "opacity-50"}`}>
        <span className="meta">&nbsp;</span>
        <span className="flex h-9 items-center gap-1.5 border border-rule-soft bg-paper px-2 text-sm">
          <input type="checkbox" name="last100" value="1" defaultChecked={values.last100 === "1"} disabled={!canLast100} className="size-3.5 accent-ink" />
          Last 100 trades
        </span>
        {!canLast100 ? <span className="meta normal-case text-muted">Only {eligibleTrades} eligible so far</span> : null}
      </label>

      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Account</span>
        <Select name="accountId" defaultValue={values.accountId ?? ""} className="h-9 w-40">
          <option value="">All accounts</option>
          {options.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nickname}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Firm</span>
        <Select name="firmId" defaultValue={values.firmId ?? ""} className="h-9 w-32">
          <option value="">All firms</option>
          {options.firms.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Phase</span>
        <Select name="phaseId" defaultValue={values.phaseId ?? ""} className="h-9 w-32">
          <option value="">All phases</option>
          {phases.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Instrument</span>
        <Select name="instrumentId" defaultValue={values.instrumentId ?? ""} className="h-9 w-32">
          <option value="">All instruments</option>
          {options.instruments.map((i) => (
            <option key={i.id} value={i.id}>
              {i.symbol}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Strategy</span>
        <Select name="strategyId" defaultValue={values.strategyId ?? ""} className="h-9 w-32">
          <option value="">All strategies</option>
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Setup</span>
        <Select name="setupId" defaultValue={values.setupId ?? ""} className="h-9 w-32">
          <option value="">All setups</option>
          {setups.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Direction</span>
        <Select name="direction" defaultValue={values.direction ?? ""} className="h-9 w-28">
          <option value="">Long &amp; short</option>
          <option value="long">Long</option>
          <option value="short">Short</option>
        </Select>
      </label>
      {values.assetClass !== "crypto" ? (
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Session</span>
          <Select name="session" defaultValue={values.session ?? ""} className="h-9 w-32">
            <option value="">Any session</option>
            {FOREX_SESSIONS.map((s) => (
              <option key={s} value={s}>
                {SESSION_LABELS[s]}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">Timeframe</span>
        <Select name="timeframe" defaultValue={values.timeframe ?? ""} className="h-9 w-24">
          <option value="">Any</option>
          {TIMEFRAMES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </label>

      <ContextFilters options={options} values={values} />

      <Button type="submit" variant="primary" size="sm">
        Apply
      </Button>
      <a href={action} className="text-[0.8125rem] text-muted hover:text-ink hover:underline">
        Clear
      </a>
    </form>
  );
}
