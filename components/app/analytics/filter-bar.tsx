import { Button, Select } from "@/components/ui/ui";
import type { FilterOptions } from "@/lib/journal/server/analytics";

/**
 * Plain GET form for the analytics/calendar filter bars. No client JS: the
 * browser's own form submission rewrites the URL's search params, which the
 * page reads on the server. `hidden` carries any params the form itself
 * doesn't expose (e.g. `day=` on the calendar) so they survive a submit.
 */
export function JournalFilterBar({
  action,
  options,
  values,
  showDirection,
  showStrategy,
  showInstrument,
  hidden,
}: {
  action: string;
  options: FilterOptions;
  values: { from?: string; to?: string; accountId?: string; firmId?: string; phaseId?: string; direction?: string; strategyId?: string; instrumentId?: string };
  showDirection?: boolean;
  showStrategy?: boolean;
  showInstrument?: boolean;
  hidden?: Record<string, string | undefined>;
}) {
  const phases = values.accountId ? options.phases.filter((p) => p.accountId === values.accountId) : options.phases;
  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-3 border border-rule-soft bg-paper-2 p-3">
      {hidden
        ? Object.entries(hidden)
            .filter(([, v]) => v)
            .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)
        : null}
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">From</span>
        <input type="date" name="from" defaultValue={values.from} className="h-9 border border-rule-soft bg-paper px-2 text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="meta">To</span>
        <input type="date" name="to" defaultValue={values.to} className="h-9 border border-rule-soft bg-paper px-2 text-sm" />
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
        <Select name="firmId" defaultValue={values.firmId ?? ""} className="h-9 w-36">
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
        <Select name="phaseId" defaultValue={values.phaseId ?? ""} className="h-9 w-36">
          <option value="">All phases</option>
          {phases.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      {showDirection ? (
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Direction</span>
          <Select name="direction" defaultValue={values.direction ?? ""} className="h-9 w-32">
            <option value="">Long &amp; short</option>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </Select>
        </label>
      ) : null}
      {showStrategy ? (
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Strategy</span>
          <Select name="strategyId" defaultValue={values.strategyId ?? ""} className="h-9 w-36">
            <option value="">All strategies</option>
            {options.strategies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      {showInstrument ? (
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
      ) : null}
      <Button type="submit" variant="primary" size="sm">
        Apply
      </Button>
      <a href={action} className="text-[0.8125rem] text-muted hover:text-ink hover:underline">
        Clear
      </a>
    </form>
  );
}
