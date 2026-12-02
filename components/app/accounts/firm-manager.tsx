"use client";

/* eslint-disable @next/next/no-img-element -- admin logo thumbnails are plain <img> for instant previews */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { createFirmAction, deleteFirmAction, setFirmActiveAction, updateFirmAction } from "@/lib/journal/actions/firms";
import { validateFirmForm, type FirmFieldKey } from "@/lib/journal/account-subform-validation";
import type { FirmRow } from "@/lib/journal/server/firms";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import type { MediaItem } from "@/lib/media/service";
import { useToast } from "@/components/ui/toast";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Badge, Button, cx, ConfirmDialog, Dialog, EmptyState, Field, Input, Notice, Textarea } from "@/components/ui/ui";

const FIRM_FIELD_LABELS: Record<FirmFieldKey, string> = { name: "Name", website: "Website" };

export function FirmManager({ firms }: { firms: FirmRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<FirmRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<FirmRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function toggleActive(firm: FirmRow) {
    setBusyId(firm.id);
    startTransition(async () => {
      const res = await setFirmActiveAction(firm.id, !firm.active);
      setBusyId(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show(firm.active ? `Deactivated "${firm.name}"` : `Reactivated "${firm.name}"`, "success");
      router.refresh();
    });
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="meta">{firms.length} prop firm{firms.length === 1 ? "" : "s"}</p>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <span aria-hidden>+</span> New firm
        </Button>
      </div>

      {firms.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title="No prop firms yet"
            description="Add the challenge providers you trade with. Accounts reference a firm by id, so renaming one later never changes any history."
            action={
              <Button variant="primary" onClick={() => setEditing("new")}>
                Add the first firm
              </Button>
            }
          />
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-y border-ink">
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Firm</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Website</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Accounts</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Status</th>
                <th scope="col" className="w-10 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {firms.map((f) => (
                <tr key={f.id} className="border-b border-rule-soft align-top">
                  <th scope="row" className="py-3.5 pr-4 font-normal">
                    <div className="flex items-center gap-3">
                      {f.logoUrl ? (
                        <img src={f.logoUrl} alt="" className="size-9 shrink-0 bg-paper-2 object-cover" />
                      ) : (
                        <span className="flex size-9 shrink-0 items-center justify-center bg-paper-2 font-mono text-[0.625rem] text-muted" aria-hidden>
                          {f.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <span className="font-serif text-base leading-snug text-ink">{f.name}</span>
                        {f.description ? <p className="mt-0.5 line-clamp-1 max-w-sm text-[0.8125rem] text-muted">{f.description}</p> : null}
                      </div>
                    </div>
                  </th>
                  <td className="py-3.5 pr-4 text-ink-2">
                    {f.website ? (
                      <a href={f.website} target="_blank" rel="noopener noreferrer" className="hover:text-ink hover:underline">
                        {f.website.replace(/^https?:\/\//, "")}
                      </a>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="py-3.5 pr-4 text-right font-mono tabular text-ink">{f.accountsCount}</td>
                  <td className="py-3.5 pr-4">
                    <Badge tone={f.active ? "success" : "neutral"}>{f.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(f)}>
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" loading={busyId === f.id} onClick={() => toggleActive(f)}>
                        {f.active ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeleting(f)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing ? (
        <FirmFormDialog
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          firms={firms}
          onClose={() => setEditing(null)}
          onOpenExisting={(firm) => setEditing(firm)}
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
          confirmLabel="Delete firm"
          description="This cannot be undone."
          onConfirm={() => {
            startTransition(async () => {
              const res = await deleteFirmAction(deleting.id);
              if (!res.ok) {
                toast.show(res.error, "error");
                return;
              }
              toast.show(`Deleted "${deleting.name}"`, "success");
              setDeleting(null);
              router.refresh();
            });
          }}
        >
          {deleting.accountsCount > 0 ? (
            <Notice tone="warning">This firm is used by {deleting.accountsCount} account(s) and cannot be deleted. Deactivate it instead.</Notice>
          ) : (
            <p className="text-sm text-ink-2">No accounts use this firm yet.</p>
          )}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function FirmFormDialog({
  initial,
  firms,
  onClose,
  onOpenExisting,
  onSaved,
}: {
  initial: FirmRow | null;
  firms: FirmRow[];
  onClose: () => void;
  onOpenExisting: (firm: FirmRow) => void;
  onSaved: (name: string) => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [website, setWebsite] = useState(initial?.website ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [logoId, setLogoId] = useState<string | null>(initial?.logoId ?? null);
  const [logoUrl, setLogoUrl] = useState<string | null>(initial?.logoUrl ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [serverError, setServerError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const issues = validateFirmForm({ name, website }, firms, initial?.id ?? null);
  const live = useLiveIssues(issues);

  function applyName(value: string) {
    const dup = firms.find((f) => f.id === value);
    if (dup) {
      onOpenExisting(dup);
      return;
    }
    setName(value);
  }

  function submit() {
    setServerError(null);
    if (!live.submit()) return;
    const values = { name: name.trim(), website: website.trim(), description: description.trim(), notes: notes.trim(), active, logoId };
    startTransition(async () => {
      const res = initial ? await updateFirmAction(initial.id, values) : await createFirmAction(values);
      if (!res.ok) {
        setServerError({ field: res.field, message: res.error });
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
      title={initial ? "Edit firm" : "New firm"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>{initial ? "Save changes" : "Add firm"}</Button>
        </>
      }
    >
      <form id={formId} className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {serverError && !serverError.field ? <Notice tone="error">{serverError.message}</Notice> : null}
        <Field label="Name" htmlFor={`${formId}-name`} error={serverError?.field === "name" ? serverError.message : live.message("name", applyName)}>
          <Input id={`${formId}-name`} value={name} onChange={(e) => setName(e.target.value)} {...live.inputProps("name")} data-autofocus required />
        </Field>
        <Field label="Website" htmlFor={`${formId}-site`} hint="Optional, e.g. https://example.com" error={serverError?.field === "website" ? serverError.message : live.message("website", setWebsite)}>
          <Input id={`${formId}-site`} type="url" value={website} onChange={(e) => setWebsite(e.target.value)} {...live.inputProps("website")} placeholder="https://" />
        </Field>
        <ErrorSummary issues={live.visible} labels={FIRM_FIELD_LABELS} fieldId={(key) => `${formId}-${key === "website" ? "site" : key}`} />
        <Field label="Logo">
          <div className="flex items-center gap-3">
            {logoUrl ? <img src={logoUrl} alt="" className="size-14 bg-paper-2 object-cover" /> : <span className="flex size-14 items-center justify-center bg-paper-2 text-muted">—</span>}
            <Button type="button" variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>Choose image</Button>
            {logoId ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setLogoId(null); setLogoUrl(null); }}>
                Remove
              </Button>
            ) : null}
          </div>
        </Field>
        <Field label="Description" htmlFor={`${formId}-desc`} hint="Internal notes about the firm (challenge rules, support, etc.)">
          <Textarea id={`${formId}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        </Field>
        <Field label="Notes" htmlFor={`${formId}-notes`}>
          <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>
        <label className={cx("flex items-center gap-3 text-sm")}>
          <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
      </form>
      <MediaPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(items: MediaItem[]) => {
          const item = items[0];
          if (item) {
            setLogoId(item.id);
            setLogoUrl(item.url);
          }
        }}
        title="Choose a firm logo"
      />
    </Dialog>
  );
}
