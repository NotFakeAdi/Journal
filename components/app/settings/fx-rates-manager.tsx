"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { Button, Field, Input } from "@/components/ui/ui";
import { addFxRateAction, deleteFxRateAction } from "@/lib/journal/actions/settings";

type FxRateRow = { id: string; fromCurrency: string; toCurrency: string; rate: number; asOf: string; note: string };

export function FxRatesManager({ rates }: { rates: FxRateRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState({ fromCurrency: "", toCurrency: "", rate: "", asOf: new Date().toISOString().slice(0, 10), note: "" });
  const [saving, startSaving] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function add() {
    startSaving(async () => {
      const res = await addFxRateAction({ ...form, rate: Number(form.rate) });
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Rate added", "success");
      setForm((f) => ({ ...f, fromCurrency: "", toCurrency: "", rate: "", note: "" }));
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
        <Field label="From">
          <Input value={form.fromCurrency} onChange={(e) => setForm((f) => ({ ...f, fromCurrency: e.target.value.toUpperCase() }))} maxLength={3} placeholder="EUR" />
        </Field>
        <Field label="To">
          <Input value={form.toCurrency} onChange={(e) => setForm((f) => ({ ...f, toCurrency: e.target.value.toUpperCase() }))} maxLength={3} placeholder="USD" />
        </Field>
        <Field label="Rate">
          <Input type="number" step="0.000001" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} />
        </Field>
        <Field label="As of">
          <Input type="date" value={form.asOf} onChange={(e) => setForm((f) => ({ ...f, asOf: e.target.value }))} />
        </Field>
        <Field label="Note">
          <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </Field>
        <div className="col-span-2 sm:col-span-5">
          <Button variant="secondary" size="sm" onClick={add} loading={saving && !deletingId} disabled={!form.fromCurrency || !form.toCurrency || !form.rate}>
            Add rate
          </Button>
        </div>
      </div>

      {rates.length ? (
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-ink">
              <th className="label py-2 pr-4 font-semibold">Pair</th>
              <th className="label py-2 pr-4 text-right font-semibold">Rate</th>
              <th className="label py-2 pr-4 font-semibold">As of</th>
              <th className="label py-2 font-semibold">Note</th>
              <th className="label py-2" />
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
