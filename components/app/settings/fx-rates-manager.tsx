"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { useToast } from "@/components/ui/toast";
import { Button, Field, Input } from "@/components/ui/ui";
import { addFxRateAction, deleteFxRateAction } from "@/lib/journal/actions/settings";
import { FX_RATE_FIELD_LABELS, validateFxRateForm } from "@/lib/journal/settings-validation";

type FxRateRow = { id: string; fromCurrency: string; toCurrency: string; rate: number; asOf: string; note: string };

const today = () => new Date().toISOString().slice(0, 10);

export function FxRatesManager({ rates }: { rates: FxRateRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const [form, setForm] = useState({ fromCurrency: "", toCurrency: "", rate: "", asOf: today(), note: "" });
  const [saving, startSaving] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const live = useLiveIssues(validateFxRateForm(form, today()));

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function add() {
    if (!live.submit()) return;
    startSaving(async () => {
      const res = await addFxRateAction({ ...form, rate: Number(form.rate) });
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Rate added", "success");
      setForm((f) => ({ ...f, fromCurrency: "", toCurrency: "", rate: "", note: "" }));
      live.reset();
      router.refresh();
    });
  }

  function remove(id: string) {
    setDeletingId(id);
    startSaving(async () => {
      const res = await deleteFxRateAction(id);
      setDeletingId(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">Nothing is fetched automatically. Add a rate for every currency pair you want combined into the reporting currency.</p>

      <div className="grid grid-cols-2 gap-3 border border-rule-soft p-3 sm:grid-cols-5">
        <Field label="From" htmlFor={`${id}-from`} error={live.message("fromCurrency", (v) => set("fromCurrency", v))}>
          <Input id={`${id}-from`} value={form.fromCurrency} onChange={(e) => set("fromCurrency", e.target.value.toUpperCase())} maxLength={4} placeholder="EUR" {...live.inputProps("fromCurrency")} />
        </Field>
        <Field label="To" htmlFor={`${id}-to`} error={live.message("toCurrency", (v) => set("toCurrency", v))}>
          <Input id={`${id}-to`} value={form.toCurrency} onChange={(e) => set("toCurrency", e.target.value.toUpperCase())} maxLength={4} placeholder="USD" {...live.inputProps("toCurrency")} />
        </Field>
        <Field label="Rate" htmlFor={`${id}-rate`} error={live.message("rate", (v) => set("rate", v))}>
          <Input id={`${id}-rate`} type="number" step="0.000001" value={form.rate} onChange={(e) => set("rate", e.target.value)} {...live.inputProps("rate")} />
        </Field>
        <Field label="As of" htmlFor={`${id}-asof`} error={live.message("asOf", (v) => set("asOf", v))}>
          <Input id={`${id}-asof`} type="date" value={form.asOf} onChange={(e) => set("asOf", e.target.value)} {...live.inputProps("asOf")} />
        </Field>
        <Field label="Note" htmlFor={`${id}-note`}>
          <Input id={`${id}-note`} value={form.note} onChange={(e) => set("note", e.target.value)} />
        </Field>
        <div className="col-span-2 space-y-2 sm:col-span-5">
          <ErrorSummary issues={live.visible} labels={FX_RATE_FIELD_LABELS} fieldId={(k) => `${id}-${k === "fromCurrency" ? "from" : k === "toCurrency" ? "to" : k === "asOf" ? "asof" : "rate"}`} />
          <Button variant="secondary" size="sm" onClick={add} loading={saving && !deletingId} disabled={!form.fromCurrency || !form.toCurrency || !form.rate}>
            Add rate
          </Button>
        </div>
      </div>

      {rates.length ? (
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-ink">
              <th scope="col" className="label py-2 pr-4 font-semibold">Pair</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">Rate</th>
              <th scope="col" className="label py-2 pr-4 font-semibold">As of</th>
              <th scope="col" className="label py-2 font-semibold">Note</th>
              <th scope="col" className="label py-2" />
            </tr>
          </thead>
          <tbody>
            {rates.map((r) => (
              <tr key={r.id} className="border-b border-rule-soft">
                <td className="py-2 pr-4 font-mono">
                  {r.fromCurrency} → {r.toCurrency}
                </td>
                <td className="py-2 pr-4 text-right font-mono tabular">{r.rate}</td>
                <td className="py-2 pr-4">{r.asOf}</td>
                <td className="py-2 text-muted">{r.note}</td>
                <td className="py-2 text-right">
                  <Button variant="ghost" size="sm" onClick={() => remove(r.id)} loading={deletingId === r.id}>
                    Delete
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-muted">No rates recorded yet.</p>
      )}
    </div>
  );
}
