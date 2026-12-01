"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, ConfirmDialog } from "@/components/ui/ui";
import { rollbackImportAction } from "@/lib/journal/actions/import";
import type { ImportBatchRow } from "@/lib/journal/server/import";

export function ImportHistory({ batches }: { batches: ImportBatchRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<string | null>(null);
  const [removing, startRemoving] = useTransition();

  function remove(id: string) {
    startRemoving(async () => {
      const res = await rollbackImportAction(id);
      setTarget(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show(`Removed ${res.data.removed} trade(s)`, "success");
      router.refresh();
    });
  }

  if (!batches.length) return <p className="text-sm text-muted">No imports yet.</p>;

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-ink">
              <th scope="col" className="label py-2 pr-4 font-semibold">
                File
              </th>
              <th scope="col" className="label py-2 pr-4 font-semibold">
                Asset class
              </th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">
                Created
              </th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">
                Duplicates
              </th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">
                Errors
              </th>
              <th scope="col" className="label py-2 font-semibold" />
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id} className="border-b border-rule-soft">
                <td className="py-2 pr-4">{b.filename || "—"}</td>
                <td className="py-2 pr-4">{b.assetClass}</td>
                <td className="py-2 pr-4 text-right font-mono tabular">{b.createdCount}</td>
                <td className="py-2 pr-4 text-right font-mono tabular">{b.duplicateCount}</td>
                <td className="py-2 pr-4 text-right font-mono tabular">{b.errorCount}</td>
                <td className="py-2 text-right">
                  {b.rolledBackAt ? (
                    <Badge tone="archived">Removed</Badge>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setTarget(b.id)}>
                      Remove this import
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={target !== null}
        onClose={() => setTarget(null)}
        onConfirm={() => target && remove(target)}
        loading={removing}
        title="Remove this import?"
        description="Every trade this import created is deleted. Trades you have since edited are deleted too."
      />
    </>
  );
}
