"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { duplicateTradeAction } from "@/lib/journal/actions/trades";
import { LinkButton } from "@/components/ui/link-button";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/ui";
import { useDeleteTradeWithUndo } from "./undo-delete";

/** Edit · Duplicate · Compare · Delete for a trade's read view. */
export function TradeActions({ id, assetClass }: { id: string; assetClass: "forex" | "crypto" }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const deleteWithUndo = useDeleteTradeWithUndo();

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
      <Button
        size="sm"
        variant="ghost"
        className="text-danger"
        loading={pending}
        onClick={() =>
          // Soft delete: back to /trades, where the Undo bar offers to bring it back.
          start(async () => {
            if (await deleteWithUndo(id, "this trade")) {
              router.push("/trades");
              router.refresh();
            }
          })
        }
      >
        Delete
      </Button>
    </div>
  );
}
