"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { duplicateTradeAction } from "@/lib/journal/actions/trades";
import { SESSION_LABELS, type ForexSession } from "@/lib/journal/constants";
import type { TradeListResult, TradeListRow } from "@/lib/journal/server/trades";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/toast";
import { Button, cx } from "@/components/ui/ui";
import { UndoDeleteBar, useDeleteTradeWithUndo } from "./undo-delete";
import { LinkButton } from "@/components/ui/link-button";

function money(v: number | null, currency: string): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${abs} ${currency}`;
}
function rText(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}R`;
}
const href = (t: Pick<TradeListRow, "assetClass" | "id">) => `/${t.assetClass}/trades/${t.id}`;

/**
 * Trade history table (Forex + Crypto): expandable rows with an inline
 * summary, per-row actions (open, duplicate, delete), and "Compare" for two
 * ticked trades. Totals are per currency — never summed across currencies.
 */
export function TradeList({
  result,
  labels = {},
  pageBase,
  assetClass,
}: {
  result: TradeListResult;
  labels?: Record<string, { strategies: string[]; mistakes: string[] }>;
  /** URL of this filtered view without `page` (e.g. "/trades?status=closed"); enables page links. */
  pageBase?: string;
  /** @deprecated The list now shows both asset classes; kept for older callers. */
  assetClass?: "forex" | "crypto";
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string[]>([]);
  const deleteWithUndo = useDeleteTradeWithUndo();
  void assetClass;

  function toggle(set: Set<string>, id: string) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }
  function select(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-2)));
  }

  const totals = Object.entries(result.totals.netByCurrency);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="meta normal-case">
          {result.totals.count.toLocaleString("en-US")} trade{result.totals.count === 1 ? "" : "s"}
          {totals.length ? ` · net ${totals.map(([cur, net]) => money(net, cur)).join(" · ")}` : ""}
          {result.totals.totalR != null ? ` · ${rText(result.totals.totalR)} total` : ""}
        </p>
        <div className="flex items-center gap-2">
          <span className="meta normal-case">{selected.length ? `${selected.length} of 2 ticked` : "Tick two trades to compare"}</span>
          {selected.length === 2 ? (
            <LinkButton size="sm" variant="primary" href={`/compare?a=${selected[0]}&b=${selected[1]}`}>
              Compare
            </LinkButton>
          ) : (
            <Button size="sm" variant="secondary" disabled>
              Compare
            </Button>
          )}
          {selected.length ? (
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto border-t border-ink">
        <table className="w-full min-w-[860px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule-soft">
              <th scope="col" className="w-8 py-2.5">
                <span className="sr-only">Compare</span>
              </th>
              <th scope="col" className="w-8 py-2.5">
                <span className="sr-only">Expand</span>
              </th>
              <th scope="col" className="label py-2.5">Date</th>
              <th scope="col" className="label py-2.5">Instrument</th>
              <th scope="col" className="label py-2.5">Account</th>
              <th scope="col" className="label py-2.5">Side</th>
              <th scope="col" className="label py-2.5">Status</th>
              <th scope="col" className="label py-2.5 text-right">Net</th>
              <th scope="col" className="label py-2.5 text-right">R</th>
              <th scope="col" className="py-2.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="motion-rows">
            {result.items.map((t) => {
              const open = expanded.has(t.id);
              const l = labels[t.id];
              return (
                <Fragment key={t.id}>
                  <tr className={cx("border-b border-rule-soft align-middle", open && "border-b-0 bg-paper-2/50")}>
                    <td className="py-2.5">
                      <input
                        type="checkbox"
                        className="size-4 accent-ink"
                        aria-label={`Select ${t.instrumentSymbol} ${t.tradeDate} for comparison`}
                        checked={selected.includes(t.id)}
                        onChange={() => select(t.id)}
                      />
                    </td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => setExpanded((s) => toggle(s, t.id))}
                        aria-expanded={open}
                        aria-label={open ? "Hide summary" : "Show summary"}
                        className="px-1 text-muted hover:text-ink"
                      >
                        <span aria-hidden className={cx("inline-block transition-transform duration-200", open && "rotate-90")}>
                          ▸
                        </span>
                      </button>
                    </td>
                    <td className="py-2.5 tabular">
                      <Link href={href(t)} className="hover:underline">
                        {t.tradeDate}
                      </Link>
                    </td>
                    <td className="py-2.5">
                      <span className="font-medium">{t.instrumentSymbol}</span>
                      <span className="meta ml-1.5 normal-case">{t.assetClass === "forex" ? "FX" : "Crypto"}</span>
                    </td>
                    <td className="py-2.5">
                      {t.accountNickname}
                      {t.phaseName ? <span className="meta ml-1.5 normal-case">{t.phaseName}</span> : null}
                    </td>
                    <td className="py-2.5 capitalize">{t.direction}</td>
                    <td className="py-2.5 capitalize">{t.status}</td>
                    <td className={cx("py-2.5 text-right font-mono tabular", typeof t.netPnl === "number" && t.netPnl !== 0 && "font-semibold")}>{money(t.netPnl, t.currency)}</td>
                    <td className="py-2.5 text-right font-mono tabular">{rText(t.realizedR)}</td>
                    <td className="py-2.5 text-right">
                      <div className="flex justify-end gap-0.5">
                        <Link href={href(t)} className="label px-2 py-1 hover:underline">
                          Open
                        </Link>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() =>
                            start(async () => {
                              const res = await duplicateTradeAction(t.id);
                              if (!res.ok) {
                                toast.show(res.error, "error");
                                return;
                              }
                              toast.show("Duplicated — editing the copy", "success");
                              router.push(`/${t.assetClass}/trades/${res.data.id}?edit=1`);
                            })
                          }
                        >
                          Duplicate
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger"
                          disabled={pending}
                          onClick={() =>
                            // Soft delete: the trade goes to Recently deleted and the Undo bar appears.
                            start(async () => {
                              if (await deleteWithUndo(t.id, `${t.instrumentSymbol} ${t.direction} on ${t.tradeDate}`)) {
                                setSelected((s) => s.filter((x) => x !== t.id));
                                router.refresh();
                              }
                            })
                          }
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {open ? (
                    <tr className="border-b border-rule-soft bg-paper-2/50">
                      <td />
                      <td colSpan={9} className="pb-4 pr-4 pt-1">
                        <dl className="grid gap-x-6 gap-y-1.5 text-[0.8125rem] sm:grid-cols-2 lg:grid-cols-4">
                          <Pair k="Entry → exit" v={`${t.entryPrice.toFixed(t.pricePrecision)} → ${t.exitPrice != null ? t.exitPrice.toFixed(t.pricePrecision) : "—"}`} />
                          <Pair k="Stop / target" v={`${t.stopLoss != null ? t.stopLoss.toFixed(t.pricePrecision) : "—"} / ${t.takeProfit != null ? t.takeProfit.toFixed(t.pricePrecision) : "—"}`} />
                          <Pair k={t.assetClass === "forex" ? "Lots" : "Quantity"} v={`${t.quantity}${t.sizeInput ? ` (entered as ${t.sizeInput.unit === "quote" ? t.sizeInput.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : t.sizeInput.amount} ${t.sizeInput.currency})` : ""}`} />
                          <Pair k="Risk" v={`${t.initialRisk != null ? money(t.initialRisk, t.currency).replace(/^\+/, "") : "—"}${t.riskPct != null ? ` (${t.riskPct.toFixed(2)}%)` : ""}`} />
                          <Pair k="Planned R:R" v={t.plannedRr != null ? `${t.plannedRr.toFixed(2)}R` : "—"} />
                          <Pair k="Timeframe" v={`${t.timeframe || "—"}${t.analysisTimeframes?.length ? ` · context ${t.analysisTimeframes.join(", ")}` : ""}`} />
                          {t.assetClass === "forex" ? <Pair k="Session" v={t.session ? (SESSION_LABELS[t.session as ForexSession] ?? t.session) : "—"} /> : null}
                          <Pair k={t.entryModels?.length > 1 ? "Entry models" : "Entry model"} v={(t.entryModels?.length ? t.entryModels : t.entryModel ? [t.entryModel] : []).join(", ") || "—"} />
                          {t.confluences?.length ? <Pair k="Confluences" v={t.confluences.join(", ")} /> : null}
                          <Pair k="Strategies" v={l?.strategies.join(", ") || "—"} />
                          <Pair k="Mistakes" v={l?.mistakes.join(", ") || "None"} />
                        </dl>
                        {t.thesis ? <p className="mt-2 max-w-3xl text-[0.8125rem] text-ink-2"><span className="label mr-2">Thesis</span>{t.thesis}</p> : null}
                        {t.lesson ? <p className="mt-1 max-w-3xl text-[0.8125rem] text-ink-2"><span className="label mr-2">Lesson</span>{t.lesson}</p> : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
            {!result.items.length ? (
              <tr>
                <td colSpan={10} className="py-12 text-center text-sm text-muted">
                  No trades match these filters.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {pageBase ? (
        <Pagination page={result.page} pages={result.pages} makeHref={(n) => (n === 1 ? pageBase : `${pageBase}${pageBase.includes("?") ? "&" : "?"}page=${n}`)} />
      ) : result.pages > 1 ? (
        <p className="meta">
          Page {result.page} of {result.pages}
        </p>
      ) : null}

      <div className="flex justify-end">
        <Link href="/trades/deleted" className="label hover:underline">
          Recently deleted
        </Link>
      </div>

      <UndoDeleteBar />
    </div>
  );
}

function Pair({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted">{k}</dt>
      <dd className="font-mono tabular text-ink">{v}</dd>
    </div>
  );
}
