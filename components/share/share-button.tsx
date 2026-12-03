"use client";

import { useCallback, useState, useTransition } from "react";
import { Button, Dialog } from "@/components/ui/ui";
import { listSharesForResourceAction } from "@/lib/share/actions";
import type { ShareListItem, ShareResourceType } from "@/lib/share/types";
import { ShareCreateForm } from "./share-create-form";
import { ShareList } from "./share-list";

/**
 * Drop-in "Share" button for a trade or review page: opens a dialog that
 * creates a code-protected guest link for this one resource and lists its
 * existing shares. For a report (no id) the dialog asks for scope and dates.
 */
export function ShareButton({ resourceType, resourceId, defaultTitle }: { resourceType: ShareResourceType; resourceId?: string; defaultTitle: string }) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<ShareListItem[] | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const result = await listSharesForResourceAction(resourceType, resourceId ?? null);
      setShares(result.ok ? result.data : []);
    });
  }, [resourceType, resourceId]);

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setOpen(true);
          load();
        }}
      >
        Share
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Share read-only" description="A private link plus a separate access code. Guests see only this item, and only the categories you tick." size="xl">
        <div className="space-y-8">
          <ShareCreateForm fixed={{ resourceType, resourceId, defaultTitle }} onCreated={load} />
          {resourceType !== "report" ? (
            <div>
              <h3 className="label mb-3 text-ink">Existing shares</h3>
              {shares === null ? <p className="text-sm text-muted">Loading…</p> : <ShareList shares={shares} onChange={load} />}
            </div>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
