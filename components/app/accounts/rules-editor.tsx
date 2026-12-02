"use client";

import { useEffect, useId } from "react";
import type { PhaseRules } from "@/lib/journal/calc/rules";
import { RULES_FIELD_LABELS, validatePhaseRules, type RulesFieldKey } from "@/lib/journal/account-subform-validation";
import { Button, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/ui";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";

/**
 * Editor for a phase's rule set (lib/journal/calc/rules.ts' `rulesSchema`).
 * Fully controlled: every change calls `onChange` with the whole next
 * object. Used for rule templates, for each phase drafted in the "new
 * account" form, and for editing one saved phase's own rule snapshot.
 *
 * Validates itself live (percentages, positive amounts, leverage, trading
 * day order…) with `lib/journal/account-subform-validation`'s
 * `validatePhaseRules`. `forceShowIssues` lets a parent form reveal every
 * issue at once on submit; `onValidityChange` lets the parent block saving
 * when this editor has a blocking error. Both are optional, so existing
 * callers (e.g. the main account form) keep working unchanged.
 */

type Limit = { kind: "percent" | "amount"; value: number };
type Live = ReturnType<typeof useLiveIssues<RulesFieldKey>>;

function LimitRow({
  id,
  fieldKey,
  label,
  limit,
  onChange,
  live,
  extra,
}: {
  id: string;
  fieldKey: RulesFieldKey;
  label: string;
  limit: Limit | null | undefined;
  onChange: (next: Limit | null) => void;
  live: Live;
  extra?: React.ReactNode;
}) {
  const on = !!limit;
  return (
    <div className="border border-rule-soft p-3">
      <Checkbox
        label={label}
        checked={on}
        onChange={(e) => onChange(e.target.checked ? { kind: "percent", value: 10 } : null)}
      />
      {on && limit ? (
        <div className="mt-3 flex flex-wrap items-end gap-3 pl-7">
          <Field label="Amount" htmlFor={id} className="w-28" error={live.message(fieldKey, (v) => onChange({ ...limit, value: Number(v) || 0 }))}>
            <Input
              id={id}
              type="number"
              min={0}
              step="any"
              value={limit.value}
              {...live.inputProps(fieldKey)}
              onChange={(e) => onChange({ ...limit, value: Number(e.target.value) || 0 })}
            />
          </Field>
          <Field label="Measured as" className="w-40">
            <Select value={limit.kind} onChange={(e) => onChange({ ...limit, kind: e.target.value as Limit["kind"] })}>
              <option value="percent">% of starting balance</option>
              <option value="amount">Fixed amount</option>
            </Select>
          </Field>
          {extra}
        </div>
      ) : null}
    </div>
  );
}

export function RulesEditor({
  value,
  onChange,
  forceShowIssues = false,
  onValidityChange,
}: {
  value: PhaseRules;
  onChange: (next: PhaseRules) => void;
  /** Reveal every issue now, e.g. because the parent form's submit was attempted. */
  forceShowIssues?: boolean;
  /** Called whenever this editor's blocking-error state changes. */
  onValidityChange?: (hasErrors: boolean) => void;
}) {
  const id = useId();
  const set = <K extends keyof PhaseRules>(key: K, v: PhaseRules[K]) => onChange({ ...value, [key]: v });

  const issues = validatePhaseRules(value);
  const live = useLiveIssues(issues);

  useEffect(() => {
    if (forceShowIssues) live.submit();
    // live.submit is stable (useCallback with a changing hasErrors dep is fine to omit here).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceShowIssues]);

  useEffect(() => {
    onValidityChange?.(live.hasErrors);
  }, [live.hasErrors, onValidityChange]);

  return (
    <div className="space-y-4">
      <LimitRow id={`${id}-profitTarget`} fieldKey="profitTarget" label="Profit target" limit={value.profitTarget} onChange={(v) => set("profitTarget", v)} live={live} />

      <LimitRow
        id={`${id}-dailyLoss`}
        fieldKey="dailyLoss"
        label="Daily loss limit"
        limit={value.dailyLoss}
        onChange={(v) => set("dailyLoss", v ? { ...v, basis: value.dailyLoss?.basis ?? "starting_balance" } : null)}
        live={live}
        extra={
          value.dailyLoss ? (
            <Field label="Resets against" className="w-52">
              <Select
                value={value.dailyLoss.basis}
                onChange={(e) => set("dailyLoss", { ...value.dailyLoss!, basis: e.target.value as "starting_balance" | "day_start_balance" })}
              >
                <option value="starting_balance">The phase&apos;s starting balance</option>
                <option value="day_start_balance">Each day&apos;s starting balance</option>
              </Select>
            </Field>
          ) : undefined
        }
      />

      <LimitRow
        id={`${id}-maxDrawdown`}
        fieldKey="maxDrawdown"
        label="Maximum drawdown"
        limit={value.maxDrawdown}
        onChange={(v) => set("maxDrawdown", v ? { ...v, mode: value.maxDrawdown?.mode ?? "static" } : null)}
        live={live}
        extra={
          value.maxDrawdown ? (
            <Field label="Floor follows" className="w-56">
              <Select
                value={value.maxDrawdown.mode}
                onChange={(e) => set("maxDrawdown", { ...value.maxDrawdown!, mode: e.target.value as "static" | "trailing" | "eod_trailing" })}
              >
                <option value="static">Static (starting balance)</option>
                <option value="trailing">Trailing (highest closed balance)</option>
                <option value="eod_trailing">End-of-day trailing</option>
              </Select>
            </Field>
          ) : undefined
        }
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Minimum trading days" htmlFor={`${id}-min`} error={live.message("minTradingDays", (v) => set("minTradingDays", v === "" ? null : Math.max(0, Number(v))))}>
          <Input
            id={`${id}-min`}
            type="number"
            min={0}
            value={value.minTradingDays ?? ""}
            placeholder="No minimum"
            {...live.inputProps("minTradingDays")}
            onChange={(e) => set("minTradingDays", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
          />
        </Field>
        <Field label="Maximum trading days" htmlFor={`${id}-max`} error={live.message("maxTradingDays", (v) => set("maxTradingDays", v === "" ? null : Math.max(0, Number(v))))}>
          <Input
            id={`${id}-max`}
            type="number"
            min={0}
            value={value.maxTradingDays ?? ""}
            placeholder="No maximum"
            {...live.inputProps("maxTradingDays")}
            onChange={(e) => set("maxTradingDays", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
          />
        </Field>
      </div>

      <div className="border border-rule-soft p-3">
        <Checkbox
          label="Consistency rule"
          description="No single day may make more than a given share of the total profit."
          checked={!!value.consistency}
          onChange={(e) => set("consistency", e.target.checked ? { maxDayShareOfProfitPct: 30 } : null)}
        />
        {value.consistency ? (
          <div className="mt-3 pl-7">
            <Field
              label="Maximum share of profit from one day (%)"
              htmlFor={`${id}-consistency`}
              className="w-48"
              error={live.message("consistency", (v) => set("consistency", { maxDayShareOfProfitPct: Number(v) || 0 }))}
            >
              <Input
                id={`${id}-consistency`}
                type="number"
                min={1}
                max={100}
                value={value.consistency.maxDayShareOfProfitPct}
                {...live.inputProps("consistency")}
                onChange={(e) => set("consistency", { maxDayShareOfProfitPct: Number(e.target.value) || 0 })}
              />
            </Field>
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Maximum leverage"
          htmlFor={`${id}-lev`}
          hint="Only trades with a recorded leverage are checked."
          error={live.message("maxLeverage", (v) => set("maxLeverage", v === "" ? null : Number(v)))}
        >
          <Input
            id={`${id}-lev`}
            type="number"
            min={0}
            step="any"
            value={value.maxLeverage ?? ""}
            placeholder="No limit"
            {...live.inputProps("maxLeverage")}
            onChange={(e) => set("maxLeverage", e.target.value === "" ? null : Number(e.target.value))}
          />
        </Field>
        <Field
          label="Maximum position size"
          htmlFor={`${id}-size`}
          hint="In the units trades are recorded in (lots, contracts…)."
          error={live.message("maxPositionSize", (v) => set("maxPositionSize", v === "" ? null : Number(v)))}
        >
          <Input
            id={`${id}-size`}
            type="number"
            min={0}
            step="any"
            value={value.maxPositionSize ?? ""}
            placeholder="No limit"
            {...live.inputProps("maxPositionSize")}
            onChange={(e) => set("maxPositionSize", e.target.value === "" ? null : Number(e.target.value))}
          />
        </Field>
      </div>

      <Field label="Allowed instruments" htmlFor={`${id}-instr`} hint="Comma-separated symbols. Leave empty to allow everything.">
        <Input
          id={`${id}-instr`}
          value={value.allowedInstruments.join(", ")}
          onChange={(e) =>
            set(
              "allowedInstruments",
              e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            )
          }
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="News trading" htmlFor={`${id}-news`}>
          <Select
            id={`${id}-news`}
            value={value.newsTrading ?? ""}
            onChange={(e) => set("newsTrading", e.target.value ? (e.target.value as "allowed" | "restricted") : null)}
          >
            <option value="">Not specified</option>
            <option value="allowed">Allowed</option>
            <option value="restricted">Restricted (checked by you — not measured here)</option>
          </Select>
        </Field>
        <Field label="Weekend holding" htmlFor={`${id}-wknd`}>
          <Select
            id={`${id}-wknd`}
            value={value.weekendHolding ?? ""}
            onChange={(e) => set("weekendHolding", e.target.value ? (e.target.value as "allowed" | "restricted") : null)}
          >
            <option value="">Not specified</option>
            <option value="allowed">Allowed</option>
            <option value="restricted">Restricted</option>
          </Select>
        </Field>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <p className="label text-ink">Custom rules</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => set("custom", [...value.custom, { label: "", description: "" }])}
          >
            + Add
          </Button>
        </div>
        <p className="mt-1 text-[0.8125rem] text-muted">Anything the engine can&apos;t check — it is listed and left for you to confirm.</p>
        {value.custom.length ? (
          <ul className="mt-3 space-y-3">
            {value.custom.map((c, i) => (
              <li key={i} className="flex gap-2 border border-rule-soft p-3">
                <div className="flex-1 space-y-2">
                  <Input
                    value={c.label}
                    placeholder="Rule name"
                    onChange={(e) =>
                      set(
                        "custom",
                        value.custom.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                      )
                    }
                  />
                  <Textarea
                    value={c.description}
                    placeholder="Description (optional)"
                    rows={2}
                    onChange={(e) =>
                      set(
                        "custom",
                        value.custom.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)),
                      )
                    }
                  />
                </div>
                <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => set("custom", value.custom.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <ErrorSummary
        issues={live.visible}
        labels={RULES_FIELD_LABELS}
        fieldId={(key) =>
          ({
            profitTarget: `${id}-profitTarget`,
            dailyLoss: `${id}-dailyLoss`,
            maxDrawdown: `${id}-maxDrawdown`,
            minTradingDays: `${id}-min`,
            maxTradingDays: `${id}-max`,
            consistency: `${id}-consistency`,
            maxLeverage: `${id}-lev`,
            maxPositionSize: `${id}-size`,
          })[key]
        }
      />
    </div>
  );
}
