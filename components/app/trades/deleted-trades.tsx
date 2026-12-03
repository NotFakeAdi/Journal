"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { permanentlyDeleteTradeAction, purgeOldDeletedTradesAction, restoreDeletedTradeAction } from "@/lib/journal/actions/trades";
import { useToast } from "@/components/ui/toast";
import { Button, ConfirmDialog, EmptyState } from "@/components/ui/ui";
import { LinkButton } from "@/components/ui/link-button";

export type DeletedTradeItem = {
  id: string;
  assetClass: "forex" | "crypto";
  tradeDate: string;
  direction: "long" | "short";
  status: string;
  instrumentSymbol: string;
  accountNickname: string;
  currency: string;
  netPnl: number | null;
  realizedR: number | null;
  /** ISO instant. */
  deletedAt: string;
};

const PURGE_DAYS = 30;

function money(v: number | null, currency: string): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${abs} ${currency}`;
}
const label = (t: DeletedTradeItem) => `${t.instrumentSymbol} ${t.direction} on ${t.tradeDate}`;

/** Recently deleted: Restore, or Delete permanently (after a confirmation that names the trade). */
export function DeletedTradesList({ rows }: { rows: DeletedTradeItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [purging, setPurging] = useState<DeletedTradeItem | null>(null);
  const [purgeOld, setPurgeOld] = useState(false);
  const [now] = useState(() => Date.now());
  const oldCount = rows.filter((r) => now - new Date(r.deletedAt).getTime() > PURGE_DAYS * 86_400_000).length;

  function restore(t: DeletedTradeItem) {
    setBusyId(t.id);
    start(async () => {
      const res = await restoreDeletedTradeAction(t.id);
      setBusyId(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show(`Restored ${res.data.label}`, "success");
      router.refresh();
    });
  }

  function destroy(t: DeletedTradeItem) {
    setPurging(null);
    setBusyId(t.id);
    start(async () => {
      const res = await permanentlyDeleteTradeAction(t.id);
      setBusyId(null);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show(`Deleted ${res.data.label} permanently`, "success");
      router.refresh();
    });
  }

  if (!rows.length) {
    return (
      <EmptyState
        title="Nothing here"
        description="Trades you delete appear here, so a delete can always be undone until you remove the trade for good."
        action={
          <LinkButton variant="secondary" href="/trades">
            Back to trades
          </LinkButton>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="meta normal-case">
          {rows.length} deleted trade{rows.length === 1 ? "" : "s"}. They are excluded from every list, statistic, report, share and export.
        </p>
        {oldCount ? (
          <Button size="sm" variant="ghost" className="text-danger" disabled={pending} onClick={() => setPurgeOld(true)}>
            Delete {oldCount} older than {PURGE_DAYS} days permanently
          </Button>
        ) : null}
      </div>
      <div className="overflow-x-auto border-t border-ink">
        <table className="w-full min-w-[720px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule-soft">
              <th scope="col" className="label py-2.5">Date</th>
              <th scope="col" className="label py-2.5">Trade</th>
              <th scope="col" className="label py-2.5">Account</th>
              <th scope="col" className="label py-2.5 text-right">Net</th>
              <th scope="col" className="label py-2.5">Deleted</th>
              <th scope="col" className="py-2.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="motion-rows">
            {rows.map((t) => (
              <tr key={t.id} className="border-b border-rule-soft align-middle">
                <td className="py-2.5 tabular">{t.tradeDate}</td>
                <td className="py-2.5">
                  <span className="font-medium">{t.instrumentSymbol}</span> <span className="capitalize">{t.direction}</span>
                  <span className="meta ml-1.5 normal-case">{t.assetClass === "forex" ? "FX" : "Crypto"} · {t.status}</span>
                </td>
                <td className="py-2.5">{t.accountNickname}</td>
                <td className="py-2.5 text-right font-mono tabular">{money(t.netPnl, t.currency)}</td>
                <td className="py-2.5 text-muted">
                  <time dateTime={t.deletedAt}>{new Date(t.deletedAt).toLocaleString()}</time>
                </td>
                <td className="py-2.5 text-right">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="secondary" loading={pending && busyId === t.id} disabled={pending} onClick={() => restore(t)}>
                      Restore
                    </Button>
                    <Button size="sm" variant="ghost" className="text-danger" disabled={pending} onClick={() => setPurging(t)}>
                      Delete permanently
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={!!purging}
        onClose={() => setPurging(null)}
        onConfirm={() => purging && destroy(purging)}
        title={purging ? `Delete ${label(purging)} permanently?` : "Delete permanently?"}
        description={
          purging
            ? `${label(purging)} (${purging.accountNickname}) is removed for good, with its fills, details, links and any screenshot no other record uses. This can't be undone.`
            : undefined
        }
        confirmLabel="Delete permanently"
        loading={pending}
      />
      <ConfirmDialog
        open={purgeOld}
        onClose={() => setPurgeOld(false)}
        onConfirm={() => {
          setPurgeOld(false);
          start(async () => {
            const res = await purgeOldDeletedTradesAction();
            if (!res.ok) {
              toast.show(res.error, "error");
              return;
            }
            toast.show(`${res.data.purged} trade(s) deleted permanently`, "success");
            router.refresh();
          });
        }}
        title={`Delete ${oldCount} trade${oldCount === 1 ? "" : "s"} permanently?`}
        description={`Every trade deleted more than ${PURGE_DAYS} days ago is removed for good, with its fills, links and any screenshot nothing else uses. This can't be undone.`}
        confirmLabel="Delete permanently"
        loading={pending}
      />
    </div>
  );
}
