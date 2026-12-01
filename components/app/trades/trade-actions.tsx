"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteTradeAction, duplicateTradeAction } from "@/lib/journal/actions/trades";
import { LinkButton } from "@/components/ui/link-button";
import { useToast } from "@/components/ui/toast";
import { Button, ConfirmDialog } from "@/components/ui/ui";

/** Edit · Duplicate · Compare · Delete for a trade's read view. */
export function TradeActions({ id, assetClass }: { id: string; assetClass: "forex" | "crypto" }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <LinkButton variant="primary" size="sm" href={`/${assetClass}/trades/${id}?edit=1`}>
        Edit
      </LinkButton>
      <Button
        size="sm"
        variant="secondary"
        loading={pending}
        onClick={() =>
          start(async () => {
            const res = await duplicateTradeAction(id);
            if (!res.ok) {
              toast.show(res.error, "error");
              return;
            }
            toast.show("Duplicated — editing the copy", "success");
            router.push(`/${assetClass}/trades/${res.data.id}?edit=1`);
          })
        }
      >
        Duplicate
      </Button>
      <LinkButton size="sm" variant="ghost" href={`/compare?a=${id}`}>
        Compare
      </LinkButton>
      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirm(true)}>
        Delete
      </Button>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          start(async () => {
            const res = await deleteTradeAction(id);
            setConfirm(false);
            if (!res.ok) {
              toast.show(res.error, "error");
              return;
            }
            toast.show("Trade deleted", "success");
            router.push("/trades");
            router.refresh();
          })
        }
        title="Delete this trade?"
        description="Its fills, screenshot links and tags go with it. This cannot be undone."
        confirmLabel="Delete trade"
        loading={pending}
      />
    </div>
  );
}
