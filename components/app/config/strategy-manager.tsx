"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { addCommonIctSmcSetupsAction, createStrategyAction, deleteStrategyAction, setStrategyActiveAction, updateStrategyAction } from "@/lib/journal/actions/strategies";
import { ASSET_CLASSES, type AssetClass } from "@/lib/journal/constants";
import { STRATEGY_FIELD_LABELS, validateStrategyForm, type StrategyFieldKey } from "@/lib/journal/config-validation";
import type { StrategyStats } from "@/lib/journal/server/strategies";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Field, Input, Panel, Select, Textarea } from "@/components/ui/ui";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";

export type StrategyRow = {
  id: string;
  kind: "strategy" | "setup";
  name: string;
  slug: string;
  description: string;
  assetClasses: AssetClass[];
  entryRules: string;
  checklist: string[];
  timeframe: string;
  session: string;
  notes: string;
  active: boolean;
  stats: StrategyStats;
};

export function StrategyManager({ strategies }: { strategies: StrategyRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<StrategyRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<StrategyRow | null>(null);
  const [pending, startPending] = useTransition();

  function remove(id: string) {
    startPending(async () => {
      const res = await deleteStrategyAction(id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Deleted", "success");
      setDeleting(null);
      router.refresh();
    });
  }

  function toggleActive(id: string, active: boolean) {
    startPending(async () => {
      const res = await setStrategyActiveAction(id, active);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      router.refresh();
    });
  }

  function addCommonSetups() {
    startPending(async () => {
      const res = await addCommonIctSmcSetupsAction();
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      if (res.data.added) {
        toast.show(`Added ${res.data.added} setup${res.data.added === 1 ? "" : "s"}`, "success");
        router.refresh();
      } else {
        toast.show("All of those setups already exist", "info");
      }
    });
  }

  return (
    <Panel
      title="Strategies & setups"
      actions={
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={addCommonSetups} disabled={pending}>
            + Add common ICT/SMC setups
          </Button>
          <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
            + New
          </Button>
        </div>
      }
    >
      {strategies.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule-soft">
                <th scope="col" className="label py-2">Name</th>
                <th scope="col" className="label py-2">Kind</th>
                <th scope="col" className="label py-2">Trades</th>
                <th scope="col" className="label py-2">Win rate</th>
                <th scope="col" className="label py-2">Net</th>
                <th scope="col" className="label py-2">Avg R</th>
                <th scope="col" className="label py-2">Profit factor</th>
                <th scope="col" className="label py-2">Best session</th>
                <th scope="col" className="label py-2">Top mistake</th>
                <th scope="col" className="label py-2">Status</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s.id} className="border-b border-rule-soft align-top">
                  <td className="py-2.5">{s.name}</td>
                  <td className="py-2.5 capitalize">{s.kind}</td>
                  <td className="py-2.5 tabular">{s.stats.trades}</td>
                  <td className="py-2.5 tabular">{s.stats.winRate != null ? `${s.stats.winRate}%` : "—"}</td>
                  <td className="py-2.5 tabular">
                    {Object.entries(s.stats.netByCurrency).map(([c, n]) => `${n >= 0 ? "+" : ""}${n.toFixed(2)} ${c}`).join(", ") || "—"}
                  </td>
                  <td className="py-2.5 tabular">{s.stats.averageR != null ? `${s.stats.averageR}R` : "—"}</td>
                  <td className="py-2.5 tabular">{s.stats.profitFactor != null ? s.stats.profitFactor : "—"}</td>
                  <td className="py-2.5">{s.stats.bestSession ?? "—"}</td>
                  <td className="py-2.5">{s.stats.mostCommonMistake ?? "—"}</td>
                  <td className="py-2.5">
                    <Badge tone={s.active ? "success" : "archived"}>{s.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggleActive(s.id, !s.active)}>
                        {s.active ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(s)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No strategies or setups yet.</p>
      )}

      {editing ? <StrategyDialog strategy={editing === "new" ? null : editing} existing={strategies} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove(deleting.id)}
        title={`Delete “${deleting?.name}”?`}
        description="Only possible when no trade links to this strategy or setup. This cannot be undone."
        confirmLabel="Delete"
        loading={pending}
      />
    </Panel>
  );
}

function StrategyDialog({ strategy, existing, onClose }: { strategy: StrategyRow | null; existing: StrategyRow[]; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [form, setForm] = useState({
    kind: strategy?.kind ?? "strategy",
    name: strategy?.name ?? "",
    description: strategy?.description ?? "",
    assetClasses: strategy?.assetClasses ?? [...ASSET_CLASSES],
    entryRules: strategy?.entryRules ?? "",
    checklist: strategy?.checklist.join("\n") ?? "",
    timeframe: strategy?.timeframe ?? "",
    session: strategy?.session ?? "",
    notes: strategy?.notes ?? "",
    active: strategy?.active ?? true,
  });
  const [pending, startPending] = useTransition();
  const fieldId = (key: string) => `${formId}-${key}`;
  const live = useLiveIssues(
    validateStrategyForm(
      { kind: form.kind as "strategy" | "setup", name: form.name, assetClasses: form.assetClasses, checklistLines: form.checklist.split("\n") },
      existing,
      strategy?.id,
    ),
  );
  const fieldError = (field: StrategyFieldKey) => (error?.field === field ? error.message : live.message(field, field === "name" ? (v) => setForm((f) => ({ ...f, name: v })) : undefined));

  function save() {
    setError(null);
    if (!live.submit()) return;
    startPending(async () => {
      const payload = {
        kind: form.kind as "strategy" | "setup",
        name: form.name,
        description: form.description,
        assetClasses: form.assetClasses,
        entryRules: form.entryRules,
        checklist: form.checklist.split("\n").map((s) => s.trim()).filter(Boolean),
        timeframe: form.timeframe,
        session: form.session,
        referenceMedia: [],
        notes: form.notes,
        active: form.active,
      };
      const res = strategy ? await updateStrategyAction(strategy.id, payload) : await createStrategyAction(payload);
      if (!res.ok) {
        setError({ message: res.error, field: res.field });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      toast.show(strategy ? "Saved" : "Created", "success");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={strategy ? `Edit “${strategy.name}”` : "New strategy or setup"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {error && !error.field ? <p className="mb-4 text-sm text-danger" role="alert">{error.message}</p> : null}
      {Object.keys(live.visible).length ? (
        <div className="mb-4">
          <ErrorSummary issues={live.visible} labels={STRATEGY_FIELD_LABELS} fieldId={fieldId} />
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Kind" htmlFor={fieldId("kind")}>
          <Select id={fieldId("kind")} value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as "strategy" | "setup" }))}>
            <option value="strategy">Strategy</option>
            <option value="setup">Setup</option>
          </Select>
        </Field>
        <Field label="Name" htmlFor={fieldId("name")} error={fieldError("name")}>
          <Input id={fieldId("name")} data-autofocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} {...live.inputProps("name")} />
        </Field>
        <Field label="Preferred timeframe" htmlFor={fieldId("timeframe")}>
          <Input id={fieldId("timeframe")} value={form.timeframe} onChange={(e) => setForm((f) => ({ ...f, timeframe: e.target.value }))} />
        </Field>
        <Field label="Preferred session" htmlFor={fieldId("session")}>
          <Input id={fieldId("session")} value={form.session} onChange={(e) => setForm((f) => ({ ...f, session: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4" id={fieldId("assetClasses")}>
        <p className="label mb-1.5">Asset classes</p>
        <div className="flex gap-4">
          {ASSET_CLASSES.map((a) => (
            <Checkbox
              key={a}
              label={a}
              checked={form.assetClasses.includes(a)}
              onChange={(e) => setForm((f) => ({ ...f, assetClasses: e.target.checked ? [...f.assetClasses, a] : f.assetClasses.filter((x) => x !== a) }))}
            />
          ))}
        </div>
        {live.message("assetClasses")}
      </div>
      <div className="mt-4 space-y-4">
        <Field label="Description" htmlFor={fieldId("description")}>
          <Textarea id={fieldId("description")} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        </Field>
        <Field label="Entry rules" htmlFor={fieldId("entryRules")}>
          <Textarea id={fieldId("entryRules")} value={form.entryRules} onChange={(e) => setForm((f) => ({ ...f, entryRules: e.target.value }))} />
        </Field>
        <Field label="Confirmation checklist" htmlFor={fieldId("checklist")} hint="One item per line." error={fieldError("checklist")}>
          <Textarea id={fieldId("checklist")} value={form.checklist} onChange={(e) => setForm((f) => ({ ...f, checklist: e.target.value }))} {...live.inputProps("checklist")} />
        </Field>
        <Field label="Notes" htmlFor={fieldId("notes")}>
          <Textarea id={fieldId("notes")} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox label="Active" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
      </div>
    </Dialog>
  );
}
