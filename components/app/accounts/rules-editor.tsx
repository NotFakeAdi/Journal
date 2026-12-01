"use client";

import { useId } from "react";
import type { PhaseRules } from "@/lib/journal/calc/rules";
import { Button, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/ui";

/**
 * Editor for a phase's rule set (lib/journal/calc/rules.ts' `rulesSchema`).
 * Fully controlled: every change calls `onChange` with the whole next
 * object. Used for rule templates, for each phase drafted in the "new
 * account" form, and for editing one saved phase's own rule snapshot.
 */

type Limit = { kind: "percent" | "amount"; value: number };

function limitRow(
  label: string,
  limit: Limit | null | undefined,
  onChange: (next: Limit | null) => void,
  extra?: React.ReactNode,
) {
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
          <Field label="Amount" className="w-28">
            <Input type="number" min={0} step="any" value={limit.value} onChange={(e) => onChange({ ...limit, value: Number(e.target.value) || 0 })} />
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

export function RulesEditor({ value, onChange }: { value: PhaseRules; onChange: (next: PhaseRules) => void }) {
  const id = useId();
  const set = <K extends keyof PhaseRules>(key: K, v: PhaseRules[K]) => onChange({ ...value, [key]: v });

  return (
    <div className="space-y-4">
      {limitRow("Profit target", value.profitTarget, (v) => set("profitTarget", v))}

      {limitRow("Daily loss limit", value.dailyLoss, (v) => set("dailyLoss", v ? { ...v, basis: value.dailyLoss?.basis ?? "starting_balance" } : null), value.dailyLoss ? (
        <Field label="Resets against" className="w-52">
          <Select
            value={value.dailyLoss.basis}
            onChange={(e) => set("dailyLoss", { ...value.dailyLoss!, basis: e.target.value as "starting_balance" | "day_start_balance" })}
          >
            <option value="starting_balance">The phase&apos;s starting balance</option>
            <option value="day_start_balance">Each day&apos;s starting balance</option>
          </Select>
        </Field>
      ) : undefined)}

      {limitRow(
        "Maximum drawdown",
        value.maxDrawdown,
        (v) => set("maxDrawdown", v ? { ...v, mode: value.maxDrawdown?.mode ?? "static" } : null),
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
        ) : undefined,
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Minimum trading days" htmlFor={`${id}-min`}>
          <Input
            id={`${id}-min`}
            type="number"
            min={0}
            value={value.minTradingDays ?? ""}
            placeholder="No minimum"
            onChange={(e) => set("minTradingDays", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
          />
        </Field>
        <Field label="Maximum trading days" htmlFor={`${id}-max`}>
          <Input
            id={`${id}-max`}
            type="number"
            min={0}
            value={value.maxTradingDays ?? ""}
            placeholder="No maximum"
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
            <Field label="Maximum share of profit from one day (%)" className="w-48">
              <Input
                type="number"
                min={1}
                max={100}
                value={value.consistency.maxDayShareOfProfitPct}
                onChange={(e) => set("consistency", { maxDayShareOfProfitPct: Number(e.target.value) || 0 })}
              />
            </Field>
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Maximum leverage" htmlFor={`${id}-lev`} hint="Only trades with a recorded leverage are checked.">
          <Input
            id={`${id}-lev`}
            type="number"
            min={0}
            step="any"
            value={value.maxLeverage ?? ""}
            placeholder="No limit"
            onChange={(e) => set("maxLeverage", e.target.value === "" ? null : Number(e.target.value))}
          />
        </Field>
        <Field label="Maximum position size" htmlFor={`${id}-size`} hint="In the units trades are recorded in (lots, contracts…).">
          <Input
            id={`${id}-size`}
            type="number"
            min={0}
            step="any"
            value={value.maxPositionSize ?? ""}
            placeholder="No limit"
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
    </div>
  );
}
