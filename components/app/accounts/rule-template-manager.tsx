"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { rulesSchema, type PhaseRules } from "@/lib/journal/calc/rules";
import { ASSET_CLASS_LABELS, ASSET_CLASSES } from "@/lib/journal/constants";
import { createRuleTemplateAction, deleteRuleTemplateAction, setRuleTemplateActiveAction, updateRuleTemplateAction } from "@/lib/journal/actions/rule-templates";
import { validateRuleTemplateForm } from "@/lib/journal/account-subform-validation";
import type { RuleTemplateRow } from "@/lib/journal/server/rule-templates";
import { useToast } from "@/components/ui/toast";
import { useLiveIssues } from "@/components/ui/field-issues";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, Field, Input, Notice, Select, Textarea } from "@/components/ui/ui";
import { RulesEditor } from "./rules-editor";

const EMPTY_RULES = rulesSchema.parse({});

export function RuleTemplateManager({ templates, firms }: { templates: RuleTemplateRow[]; firms: { id: string; name: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<RuleTemplateRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<RuleTemplateRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function toggleActive(t: RuleTemplateRow) {
    setBusyId(t.id);
    startTransition(async () => {
      const res = await setRuleTemplateActiveAction(t.id, !t.active);
      setBusyId(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="meta">{templates.length} rule template{templates.length === 1 ? "" : "s"}</p>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <span aria-hidden>+</span> New template
        </Button>
      </div>
      <p className="mt-2 max-w-2xl text-[0.8125rem] text-muted">
        A template&apos;s rules are copied into a phase when that phase is created. Editing or deleting a template afterwards never changes a phase that was already built from it.
      </p>

      {templates.length === 0 ? (
        <div className="mt-6">
          <EmptyState title="No rule templates yet" description="Save a firm's rule set once and reuse it for every account you open with them." />
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {templates.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-4 border border-rule-soft p-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-serif text-base text-ink">{t.name}</span>
                  <Badge tone={t.active ? "success" : "neutral"}>{t.active ? "Active" : "Inactive"}</Badge>
                </div>
                <p className="mt-1 text-[0.8125rem] text-muted">
                  {t.firmName ?? "Any firm"} · {t.assetClass ? ASSET_CLASS_LABELS[t.assetClass] : "Any asset class"}
                  {t.phaseName ? ` · usually "${t.phaseName}"` : ""}
                </p>
                {t.notes ? <p className="mt-1 max-w-xl text-[0.8125rem] text-ink-2">{t.notes}</p> : null}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>Edit</Button>
                <Button variant="ghost" size="sm" loading={busyId === t.id} onClick={() => toggleActive(t)}>
                  {t.active ? "Deactivate" : "Reactivate"}
                </Button>
                <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeleting(t)}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <TemplateFormDialog
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          firms={firms}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            toast.show(editing === "new" ? `Added "${name}"` : `Saved "${name}"`, "success");
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          open
          onClose={() => setDeleting(null)}
          title={`Delete "${deleting.name}"?`}
          confirmLabel="Delete template"
          description="Phases already built from this template keep their own copy of the rules and are unaffected."
          onConfirm={() => {
            startTransition(async () => {
              const res = await deleteRuleTemplateAction(deleting.id);
              if (!res.ok) {
                toast.show(res.error, "error");
                return;
              }
              toast.show(`Deleted "${deleting.name}"`, "success");
              setDeleting(null);
              router.refresh();
            });
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateFormDialog({
  initial,
  firms,
  onClose,
  onSaved,
}: {
  initial: RuleTemplateRow | null;
  firms: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [firmId, setFirmId] = useState(initial?.firmId ?? "");
  const [assetClass, setAssetClass] = useState(initial?.assetClass ?? "");
  const [phaseName, setPhaseName] = useState(initial?.phaseName ?? "");
  const [rules, setRules] = useState<PhaseRules>(initial?.rules ?? EMPTY_RULES);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [rulesInvalid, setRulesInvalid] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const [pending, startTransition] = useTransition();

  const live = useLiveIssues(validateRuleTemplateForm({ name }));

  function submit() {
    setError(null);
    setAttemptedSubmit(true);
    if (!live.submit()) return;
    if (rulesInvalid) return;
    const values = {
      name: name.trim(),
      firmId: firmId || null,
      assetClass: (assetClass || null) as "forex" | "crypto" | null,
      phaseName: phaseName.trim(),
      rules,
      notes: notes.trim(),
      active,
    };
    startTransition(async () => {
      const res = initial ? await updateRuleTemplateAction(initial.id, values) : await createRuleTemplateAction(values);
      if (!res.ok) {
        setError({ field: res.field, message: res.error });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      onSaved(values.name);
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title={initial ? "Edit rule template" : "New rule template"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>{initial ? "Save changes" : "Create template"}</Button>
        </>
      }
    >
      <form id={formId} className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor={`${formId}-name`} error={error?.field === "name" ? error.message : live.message("name", setName)}>
            <Input id={`${formId}-name`} value={name} onChange={(e) => setName(e.target.value)} {...live.inputProps("name")} data-autofocus required />
          </Field>
          <Field label="Usual phase name" htmlFor={`${formId}-phase`} hint="E.g. “Phase 1”. Just a label for your reference.">
            <Input id={`${formId}-phase`} value={phaseName} onChange={(e) => setPhaseName(e.target.value)} />
          </Field>
          <Field label="Firm" htmlFor={`${formId}-firm`}>
            <Select id={`${formId}-firm`} value={firmId} onChange={(e) => setFirmId(e.target.value)}>
              <option value="">Any firm</option>
              {firms.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Asset class" htmlFor={`${formId}-asset`}>
            <Select id={`${formId}-asset`} value={assetClass} onChange={(e) => setAssetClass(e.target.value)}>
              <option value="">Any</option>
              {ASSET_CLASSES.map((a) => (
                <option key={a} value={a}>{ASSET_CLASS_LABELS[a]}</option>
              ))}
            </Select>
          </Field>
        </div>
        <RulesEditor value={rules} onChange={setRules} forceShowIssues={attemptedSubmit} onValidityChange={setRulesInvalid} />
        <Field label="Notes" htmlFor={`${formId}-notes`}>
          <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
      </form>
    </Dialog>
  );
}
