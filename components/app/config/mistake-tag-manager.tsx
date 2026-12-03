"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { createMistakeTagAction, deleteMistakeTagAction, updateMistakeTagAction } from "@/lib/journal/actions/tags";
import { MISTAKE_FIELD_LABELS, validateMistakeTagForm } from "@/lib/journal/config-validation";
import type { MistakeTagStats } from "@/lib/journal/server/tags";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Field, Input, Panel, Textarea } from "@/components/ui/ui";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";

export type MistakeTagRow = { id: string; name: string; description: string; active: boolean; stats: MistakeTagStats };

export function MistakeTagManager({ tags }: { tags: MistakeTagRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<MistakeTagRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<MistakeTagRow | null>(null);
  const [pending, startPending] = useTransition();

  function remove(id: string) {
    startPending(async () => {
      const res = await deleteMistakeTagAction(id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Deleted", "success");
      setDeleting(null);
      router.refresh();
    });
  }

  return (
    <Panel
      title="Mistake tags"
      actions={
        <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
          + New mistake
        </Button>
      }
    >
      {tags.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule-soft">
                <th scope="col" className="label py-2">Name</th>
                <th scope="col" className="label py-2">Trades</th>
                <th scope="col" className="label py-2">Total R</th>
                <th scope="col" className="label py-2">Net impact</th>
                <th scope="col" className="label py-2">Status</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {tags.map((t) => (
                <tr key={t.id} className="border-b border-rule-soft align-top">
                  <td className="py-2.5">
                    {t.name}
                    {t.description ? <p className="meta mt-0.5 normal-case">{t.description}</p> : null}
                  </td>
                  <td className="py-2.5 tabular">{t.stats.trades}</td>
                  <td className="py-2.5 tabular">{t.stats.totalR != null ? `${t.stats.totalR}R` : "—"}</td>
                  <td className="py-2.5 tabular">
                    {Object.entries(t.stats.netByCurrency).map(([c, n]) => `${n >= 0 ? "+" : ""}${n.toFixed(2)} ${c}`).join(", ") || "—"}
                  </td>
                  <td className="py-2.5">
                    <Badge tone={t.active ? "success" : "archived"}>{t.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(t)}>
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
        <p className="text-sm text-muted">No mistake tags yet.</p>
      )}

      {editing ? <MistakeTagDialog tag={editing === "new" ? null : editing} existing={tags} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove(deleting.id)}
        title={`Delete “${deleting?.name}”?`}
        description="Only possible when no trade is tagged with this mistake. This cannot be undone."
        confirmLabel="Delete"
        loading={pending}
      />
    </Panel>
  );
}

function MistakeTagDialog({ tag, existing, onClose }: { tag: MistakeTagRow | null; existing: MistakeTagRow[]; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [form, setForm] = useState({ name: tag?.name ?? "", description: tag?.description ?? "", active: tag?.active ?? true });
  const [pending, startPending] = useTransition();
  const fieldId = (key: string) => `${formId}-${key}`;
  const live = useLiveIssues(validateMistakeTagForm(form, existing, tag?.id));

  function save() {
    setError(null);
    if (!live.submit()) return;
    startPending(async () => {
      const res = tag ? await updateMistakeTagAction(tag.id, form) : await createMistakeTagAction(form);
      if (!res.ok) {
        setError({ message: res.error, field: res.field });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      toast.show(tag ? "Saved" : "Created", "success");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tag ? `Edit “${tag.name}”` : "New mistake tag"}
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
          <ErrorSummary issues={live.visible} labels={MISTAKE_FIELD_LABELS} fieldId={fieldId} />
        </div>
      ) : null}
      <div className="space-y-4">
        <Field label="Name" htmlFor={fieldId("name")} error={error?.field === "name" ? error.message : live.message("name", (v) => setForm((f) => ({ ...f, name: v })))}>
          <Input id={fieldId("name")} data-autofocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} {...live.inputProps("name")} />
        </Field>
        <Field label="Description" htmlFor={fieldId("description")}>
          <Textarea id={fieldId("description")} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        </Field>
        <Checkbox label="Active" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
      </div>
    </Dialog>
  );
}
