"use client";

import { useState, useTransition } from "react";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, Notice } from "@/components/ui/ui";
import { deleteShareAction, previewExistingShareAction, revokeShareAction, updateSharePermissionsAction } from "@/lib/share/actions";
import type { PermissionFlags } from "@/lib/share/permissions";
import { PermissionsPicker } from "./permissions-picker";
import { SharePreview } from "./share-preview";
import { SHARE_RESOURCE_LABELS, type ShareListItem, type ShareStatus } from "@/lib/share/types";

const STATUS_LABEL: Record<ShareStatus, string> = { active: "Active", expired: "Expired", revoked: "Revoked" };

function when(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(iso)) + " UTC";
}

/** The owner's shares: status, what each shows, access count, last access; edit permissions, revoke and delete. */
export function ShareList({ shares, onChange }: { shares: ShareListItem[]; onChange?: () => void }) {
  const [confirm, setConfirm] = useState<{ kind: "revoke" | "delete"; share: ShareListItem } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<ShareListItem | null>(null);

  if (!shares.length) return <EmptyState title="No shares yet" description="Shares you create appear here with their status and how often they were opened." />;

  function run() {
    if (!confirm) return;
    const { kind, share } = confirm;
    startTransition(async () => {
      const result = kind === "revoke" ? await revokeShareAction(share.id) : await deleteShareAction(share.id);
      if (!result.ok) setError(result.error);
      else setError(null);
      setConfirm(null);
      onChange?.();
    });
  }

  return (
    <div className="space-y-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ul className="divide-y divide-rule-soft border-y border-rule-soft">
        {shares.map((s) => (
          <li key={s.id} className="flex flex-col gap-3 py-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium text-ink">{s.title}</p>
                <Badge tone={s.status === "active" ? "published" : "draft"}>{STATUS_LABEL[s.status]}</Badge>
              </div>
              <p className="mt-1 text-[0.8125rem] text-ink-2">
                {SHARE_RESOURCE_LABELS[s.resourceType]} · {s.resourceLabel}
              </p>
              <p className="mt-1 text-[0.8125rem] text-ink-2">
                <span className="text-muted">Shows: </span>
                {s.permissionSummary}
              </p>
              <p className="meta mt-1.5 normal-case tracking-normal text-muted">
                Opened {s.accessCount} {s.accessCount === 1 ? "time" : "times"} · last access {when(s.lastAccessedAt)} ·{" "}
                {s.revokedAt ? `revoked ${when(s.revokedAt)}` : s.expiresAt ? `${s.status === "expired" ? "expired" : "expires"} ${when(s.expiresAt)}` : "no expiry"}
              </p>
              <p className="meta mt-1 truncate normal-case tracking-normal text-muted">{s.path}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              {s.status === "active" ? (
                <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                  Edit permissions
                </Button>
              ) : null}
              {s.status === "active" ? (
                <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "revoke", share: s })}>
                  Revoke
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: "delete", share: s })}>
                Delete
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <EditPermissions
          key={editing.id}
          share={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChange?.();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={run}
        loading={pending}
        title={confirm?.kind === "revoke" ? "Revoke this share?" : "Delete this share?"}
        confirmLabel={confirm?.kind === "revoke" ? "Revoke" : "Delete"}
        description={
          confirm?.kind === "revoke"
            ? "The link stops working immediately, including for anyone who has already opened it. The record stays in this list."
            : "The link stops working and the record is removed from this list. This cannot be undone."
        }
      />
    </div>
  );
}

function EditPermissions({ share, onClose, onSaved }: { share: ShareListItem; onClose: () => void; onSaved: () => void }) {
  const [flags, setFlags] = useState<PermissionFlags>(share.permissions);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  function save() {
    startSaving(async () => {
      const result = await updateSharePermissionsAction(share.id, flags);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onSaved();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title="What this share shows"
      description={`${share.title} · ${SHARE_RESOURCE_LABELS[share.resourceType]}. The guest sees the change on their next page load.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            Save
          </Button>
        </div>
      }
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 space-y-4">
          <PermissionsPicker resourceType={share.resourceType} value={flags} onChange={setFlags} />
          {error ? <Notice tone="error">{error}</Notice> : null}
        </div>
        <div className="min-w-0">
          <SharePreview deps={JSON.stringify(flags)} load={() => previewExistingShareAction(share.id, flags)} />
        </div>
      </div>
    </Dialog>
  );
}
