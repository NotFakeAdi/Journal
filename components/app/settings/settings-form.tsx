"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { Button, Checkbox, Field, Input, Textarea } from "@/components/ui/ui";
import { saveSettingsAction } from "@/lib/journal/actions/settings";
import type { JournalSettings } from "@/lib/journal/settings-schema";

export function SettingsForm({ settings }: { settings: JournalSettings }) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState(settings);
  const [saving, startSaving] = useTransition();

  function set<K extends keyof JournalSettings>(key: K, value: JournalSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }
  function setSession(key: "asia" | "london" | "new_york", field: "timeZone" | "start" | "end", value: string) {
    setForm((f) => ({ ...f, sessions: { ...f.sessions, [key]: { ...f.sessions[key], [field]: value } } }));
  }

  function save() {
    startSaving(async () => {
      const res = await saveSettingsAction(form);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Journal settings saved", "success");
      router.refresh();
    });
  }

  return (
    <div className="space-y-8">
      <Checkbox
        label="Publish the journal publicly"
        description="Off: every public /journal route is a 404."
        checked={form.publicEnabled}
        onChange={(e) => set("publicEnabled", e.target.checked)}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Title">
          <Input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={120} />
        </Field>
        <Field label="Reporting currency" hint="For the combined overview; 3-letter code.">
          <Input value={form.reportingCurrency} onChange={(e) => set("reportingCurrency", e.target.value.toUpperCase())} maxLength={3} className="max-w-28" />
        </Field>
      </div>
      <Field label="Intro">
        <Textarea value={form.intro} onChange={(e) => set("intro", e.target.value)} rows={3} maxLength={2000} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-3">
        <Field label="Time zone" hint="Calendars, weekday and hour-of-day figures.">
          <Input value={form.timeZone} onChange={(e) => set("timeZone", e.target.value)} />
        </Field>
        <Field label="Breakeven R" hint="|R| at or below this counts as breakeven.">
          <Input type="number" step="0.01" min={0} max={1} value={form.breakevenR} onChange={(e) => set("breakevenR", Number(e.target.value))} />
        </Field>
        <Field label="Breakeven amount" hint="Used only when a trade has no R.">
          <Input type="number" step="0.01" min={0} value={form.breakevenAmount} onChange={(e) => set("breakevenAmount", Number(e.target.value))} />
        </Field>
      </div>

      <div>
        <p className="label">Session windows</p>
        <div className="mt-2 space-y-3">
          {(["asia", "london", "new_york"] as const).map((key) => (
            <div key={key} className="grid grid-cols-3 gap-3 border border-rule-soft p-3">
              <Field label={key.replace("_", " ")} className="col-span-3 sm:col-span-1">
                <Input value={form.sessions[key].timeZone} onChange={(e) => setSession(key, "timeZone", e.target.value)} placeholder="IANA zone" />
              </Field>
              <Field label="Start">
                <Input type="time" value={form.sessions[key].start} onChange={(e) => setSession(key, "start", e.target.value)} />
              </Field>
              <Field label="End">
                <Input type="time" value={form.sessions[key].end} onChange={(e) => setSession(key, "end", e.target.value)} />
              </Field>
            </div>
          ))}
        </div>
      </div>

      <Checkbox
        label="Show the combined Forex + Crypto overview"
        checked={form.showCombined}
        onChange={(e) => set("showCombined", e.target.checked)}
      />

      <Field label="Extra disclaimer" hint="Shown alongside the standard journal disclaimer on public pages.">
        <Textarea value={form.disclaimer} onChange={(e) => set("disclaimer", e.target.value)} rows={3} maxLength={1000} />
      </Field>

      <Button variant="primary" onClick={save} loading={saving}>
        Save settings
      </Button>
    </div>
  );
}
