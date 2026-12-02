"use client";

import { useId, useState, useTransition } from "react";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { useToast } from "@/components/ui/toast";
import { Button, Field, Input } from "@/components/ui/ui";
import { saveSettingsAction } from "@/lib/journal/actions/settings";
import { allTimeZones } from "@/lib/journal/account-validation";
import type { JournalSettings } from "@/lib/journal/settings-schema";
import { SETTINGS_FIELD_LABELS, validateSettingsForm, type SessionKey } from "@/lib/journal/settings-validation";

const SESSION_KEYS: SessionKey[] = ["asia", "london", "new_york"];

/** Maps a SettingsFieldKey to the DOM id of its input, for the error summary's "jump to field". */
function fieldDomId(formId: string, key: string): string {
  if (key === "reportingCurrency") return `${formId}-currency`;
  if (key === "timeZone") return `${formId}-tz`;
  if (key === "breakevenR") return `${formId}-be-r`;
  if (key === "breakevenAmount") return `${formId}-be-amt`;
  const [, session, field] = key.split(":");
  return `${formId}-session-${session}-${field === "timeZone" ? "tz" : field}`;
}

export function SettingsForm({ settings }: { settings: JournalSettings }) {
  const toast = useToast();
  const formId = useId();
  const [form, setForm] = useState(settings);
  const [saving, startSaving] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [zones] = useState(() => allTimeZones());

  const live = useLiveIssues(validateSettingsForm(form));

  function set<K extends keyof JournalSettings>(key: K, value: JournalSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }
  function setSession(key: "asia" | "london" | "new_york", field: "timeZone" | "start" | "end", value: string) {
    setForm((f) => ({ ...f, sessions: { ...f.sessions, [key]: { ...f.sessions[key], [field]: value } } }));
  }
  // Reads the browser's zone fresh on each click (never at render, which would
  // disagree with the server-rendered markup and trigger a hydration warning).
  function useMyTimeZone() {
    try {
      set("timeZone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
      // Unsupported environment; leave the field as it is.
    }
  }

  function save() {
    if (!live.submit()) return;
    setServerError(null);
    startSaving(async () => {
      const res = await saveSettingsAction(form);
      if (!res.ok) {
        if (res.field) {
          // The server rejected a field our live checks missed — still surface it, never silently.
          setServerError(`${res.field}: ${res.error}`);
        } else {
          setServerError(null);
        }
        toast.show(res.error, "error");
        return;
      }
      toast.show("Journal settings saved", "success");
    });
  }

  return (
    <div className="space-y-8">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Reporting currency" htmlFor={`${formId}-currency`} hint="For the combined overview; 3-letter code." error={live.message("reportingCurrency", (v) => set("reportingCurrency", v))}>
          <Input
            id={`${formId}-currency`}
            value={form.reportingCurrency}
            onChange={(e) => set("reportingCurrency", e.target.value.toUpperCase())}
            maxLength={4}
            className="max-w-28"
            {...live.inputProps("reportingCurrency")}
          />
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <Field
          label="Time zone"
          htmlFor={`${formId}-tz`}
          hint="Calendars, weekday and hour-of-day figures."
          error={live.message("timeZone", (v) => set("timeZone", v))}
          aside={
            <button type="button" onClick={useMyTimeZone} className="underline decoration-rule-soft underline-offset-2 hover:text-ink hover:decoration-ink">
              Use my time zone
            </button>
          }
        >
          <Input id={`${formId}-tz`} list={`${formId}-tz-list`} value={form.timeZone} onChange={(e) => set("timeZone", e.target.value)} {...live.inputProps("timeZone")} />
          <datalist id={`${formId}-tz-list`}>
            {zones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Field>
        <Field label="Breakeven R" htmlFor={`${formId}-be-r`} hint="|R| at or below this counts as breakeven." error={live.message("breakevenR", (v) => set("breakevenR", Number(v)))}>
          <Input id={`${formId}-be-r`} type="number" step="0.01" min={0} max={1} value={form.breakevenR} onChange={(e) => set("breakevenR", Number(e.target.value))} {...live.inputProps("breakevenR")} />
        </Field>
        <Field label="Breakeven amount" htmlFor={`${formId}-be-amt`} hint="Used only when a trade has no R." error={live.message("breakevenAmount", (v) => set("breakevenAmount", Number(v)))}>
          <Input id={`${formId}-be-amt`} type="number" step="0.01" min={0} value={form.breakevenAmount} onChange={(e) => set("breakevenAmount", Number(e.target.value))} {...live.inputProps("breakevenAmount")} />
        </Field>
      </div>

      <div>
        <p className="label">Session windows</p>
        <div className="mt-2 space-y-3">
          {SESSION_KEYS.map((key) => (
            <div key={key} className="grid grid-cols-3 gap-3 border border-rule-soft p-3">
              <Field
                label={key.replace("_", " ")}
                className="col-span-3 sm:col-span-1"
                htmlFor={`${formId}-session-${key}-tz`}
                error={live.message(`session:${key}:timeZone`, (v) => setSession(key, "timeZone", v))}
              >
                <Input
                  id={`${formId}-session-${key}-tz`}
                  list={`${formId}-tz-list`}
                  value={form.sessions[key].timeZone}
                  onChange={(e) => setSession(key, "timeZone", e.target.value)}
                  placeholder="IANA zone"
                  {...live.inputProps(`session:${key}:timeZone`)}
                />
              </Field>
              <Field label="Start" htmlFor={`${formId}-session-${key}-start`} error={live.message(`session:${key}:start`, (v) => setSession(key, "start", v))}>
                <Input id={`${formId}-session-${key}-start`} type="time" value={form.sessions[key].start} onChange={(e) => setSession(key, "start", e.target.value)} {...live.inputProps(`session:${key}:start`)} />
              </Field>
              <Field label="End" htmlFor={`${formId}-session-${key}-end`} error={live.message(`session:${key}:end`, (v) => setSession(key, "end", v))}>
                <Input id={`${formId}-session-${key}-end`} type="time" value={form.sessions[key].end} onChange={(e) => setSession(key, "end", e.target.value)} {...live.inputProps(`session:${key}:end`)} />
              </Field>
            </div>
          ))}
        </div>
      </div>

      <ErrorSummary issues={live.visible} labels={SETTINGS_FIELD_LABELS} fieldId={(k) => fieldDomId(formId, k)} />
      {serverError ? <p role="alert" className="text-[0.8125rem] text-error">{serverError}</p> : null}

      <Button variant="primary" onClick={save} loading={saving}>
        Save settings
      </Button>
    </div>
  );
}
