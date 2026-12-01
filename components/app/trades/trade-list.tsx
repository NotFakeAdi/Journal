"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { archiveTradeAction, deleteTradeAction, duplicateTradeAction, publishTradeAction, restoreTradeAction, unpublishTradeAction } from "@/lib/journal/actions/trades";
import type { TradeListResult } from "@/lib/journal/server/trades";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, ConfirmDialog } from "@/components/ui/ui";
import { useState } from "react";

const PUBLICATION_TONE = { draft: "draft", published: "published", archived: "archived" } as const;

export function TradeList({ assetClass, result }: { assetClass: "forex" | "crypto"; result: TradeListResult }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startPending] = useTransition();
  const [deleting, setDeleting] = useState<string | null>(null);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startPending(async () => {
      const res = await action();
      if (!res.ok) {
        toast.show(res.error ?? "Something went wrong.", "error");
        return;
      }
      toast.show(success, "success");
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <p className="meta">
        {result.totals.count} trade{result.totals.count === 1 ? "" : "s"} ·{" "}
        {Object.entries(result.totals.netByCurrency).map(([cur, net]) => `${net >= 0 ? "+" : ""}${net.toFixed(2)} ${cur}`).join(", ") || "no closed P&L"}
        {result.totals.totalR != null ? ` · ${result.totals.totalR >= 0 ? "+" : ""}${result.totals.totalR}R` : ""}
      </p>

      <div className="overflow-x-auto border-t border-ink">
        <table className="w-full min-w-[900px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule-soft">
              <th className="label py-2.5">Date</th>
              <th className="label py-2.5">Account</th>
              {assetClass === "crypto" ? <th className="label py-2.5">Instrument</th> : null}
              <th className="label py-2.5">Direction</th>
              <th className="label py-2.5">Status</th>
              <th className="label py-2.5">Net</th>
              <th className="label py-2.5">R</th>
              <th className="label py-2.5">Publication</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {result.items.map((t) => (
              <tr key={t.id} className="border-b border-rule-soft align-top">
                <td className="py-3">
                  <Link href={`/${assetClass}/trades/${t.id}`} className="hover:underline">
                    {t.tradeDate}
                  </Link>
                  <p className="meta mt-0.5">{t.phaseName ?? ""}</p>
                </td>
                <td className="py-3">{t.accountNickname}</td>
                {assetClass === "crypto" ? <td className="py-3">{t.instrumentSymbol}</td> : null}
                <td className="py-3 capitalize">{t.direction}</td>
                <td className="py-3 capitalize">{t.status}</td>
                <td className={`py-3 tabular ${typeof t.netPnl === "number" ? (t.netPnl >= 0 ? "text-success" : "text-danger") : ""}`}>
                  {typeof t.netPnl === "number" ? `${t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)} ${t.currency}` : "—"}
                </td>
                <td className="py-3 tabular">{typeof t.realizedR === "number" ? `${t.realizedR >= 0 ? "+" : ""}${t.realizedR}R` : "—"}</td>
                <td className="py-3">
                  <Badge tone={PUBLICATION_TONE[t.publication]}>{t.publication}</Badge>
                </td>
                <td className="py-3 text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <Link href={`/${assetClass}/trades/${t.id}`} className="label px-2 py-1 hover:underline">
                      Edit
                    </Link>
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => duplicateTradeAction(t.id), "Duplicated")}>
                      Duplicate
                    </Button>
                    {t.publication === "published" ? (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => unpublishTradeAction(t.id), "Unpublished")}>
                        Unpublish
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => publishTradeAction(t.id), "Published")}>
                        Publish
                      </Button>
                    )}
                    {t.publication === "archived" ? (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => restoreTradeAction(t.id), "Restored")}>
                        Restore
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => archiveTradeAction(t.id), "Archived")}>
                        Archive
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="text-danger" disabled={pending} onClick={() => setDeleting(t.id)}>
                      Delete
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
            {!result.items.length ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-sm text-muted">
                  No trades match these filters.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {result.pages > 1 ? (
        <nav className="flex items-center justify-between">
          <span className="meta">
            Page {result.page} of {result.pages}
          </span>
        </nav>
      ) : null}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const id = deleting!;
          setDeleting(null);
          run(() => deleteTradeAction(id), "Deleted");
        }}
        title="Delete this trade?"
        description="This cannot be undone."
        confirmLabel="Delete trade"
      />
    </div>
  );
}
