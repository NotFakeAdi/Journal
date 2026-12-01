import type { ReactNode } from "react";
import { TradeMediaGallery } from "@/components/app/media/trade-media-gallery";
import { MARKET_TYPE_LABELS, SESSION_LABELS, type ForexSession } from "@/lib/journal/constants";
import type { TradeView } from "@/lib/journal/server/trades";
import type { MediaItem } from "@/lib/media/service";

/**
 * Read view of one trade (server-rendered). Every figure is the stored,
 * server-computed value; money is shown in the trade's own currency with an
 * explicit sign, and an empty figure is "—" (never 0).
 */

function money(v: number | null | undefined, currency: string, opts: { signed?: boolean } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = v < 0 ? "−" : opts.signed && v > 0 ? "+" : "";
  return `${sign}${abs} ${currency}`;
}
function plain(v: number | null | undefined, places?: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = places === undefined ? String(v) : v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
  return v < 0 ? s.replace("-", "−") : s;
}
function price(v: number | null | undefined, precision: number): string {
  return v === null || v === undefined ? "—" : v.toFixed(Math.min(10, Math.max(0, precision)));
}

export function TradeDetailView({ view, media, timeZone }: { view: TradeView; media: Map<string, MediaItem>; timeZone: string }) {
  const t = view.trade;
  const cur = t.currency;
  const p = view.instrument.pricePrecision;
  const when = (d: Date | null) =>
    d ? new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(d) : "—";
  const duration =
    t.closedAt && t.openedAt
      ? (() => {
          const mins = Math.round((t.closedAt.getTime() - t.openedAt.getTime()) / 60_000);
          if (mins < 60) return `${mins} min`;
          if (mins < 60 * 48) return `${Math.floor(mins / 60)} h ${mins % 60} min`;
          return `${Math.round(mins / 1440)} days`;
        })()
      : null;

  const gallery = view.media
    .map((m) => {
      const item = media.get(m.mediaId);
      return item ? { id: m.mediaId, url: item.url, kind: m.kind, caption: m.caption, alt: item.alt } : null;
    })
    .filter((g): g is NonNullable<typeof g> => !!g);

  return (
    <div className="space-y-8">
      {/* Key figures */}
      <dl className="grid grid-cols-2 border-t border-ink sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Net P&L" value={t.status === "cancelled" ? "Cancelled" : money(t.netPnl, cur, { signed: true })} strong />
        <Figure label="Actual R" value={t.realizedR != null ? `${t.realizedR > 0 ? "+" : ""}${plain(t.realizedR, 2)}R` : "—"} strong />
        {view.forex ? (
          <Figure label="Pips" value={view.forex.pips != null ? `${view.forex.pips > 0 ? "+" : ""}${plain(view.forex.pips, 1)}` : "—"} />
        ) : (
          <Figure label="Margin used" value={money(view.crypto?.marginUsed, cur)} />
        )}
        <Figure label="Initial risk" value={money(t.initialRisk, cur)} />
        <Figure label="Risk" value={t.riskPct != null ? `${plain(t.riskPct, 2)}%` : "—"} />
        <Figure label="Planned R:R" value={t.plannedRr != null ? `${plain(t.plannedRr, 2)}R` : "—"} />
      </dl>

      <div className="grid gap-8 lg:grid-cols-2">
        <Block title="Execution">
          <Rows
            rows={[
              ["Account", `${view.account.nickname}${view.account.firmName ? ` · ${view.account.firmName}` : ""}`],
              ["Phase", view.phaseName ?? "—"],
              ["Instrument", `${view.instrument.symbol}${view.crypto ? ` · ${MARKET_TYPE_LABELS[view.crypto.marketType] ?? view.crypto.marketType}${view.crypto.contractType === "inverse" ? " (inverse)" : ""}` : ""}`],
              ["Direction", <span key="d" className="capitalize">{t.direction}</span>],
              ["Status", <span key="s" className="capitalize">{t.status}</span>],
              ["Opened", when(t.openedAt)],
              ["Closed", when(t.closedAt)],
              ...(duration ? ([["Held", duration]] as [string, ReactNode][]) : []),
              ["Entry", price(t.entryPrice, p)],
              ["Exit", price(t.exitPrice, p)],
              ["Stop loss", price(t.stopLoss, p)],
              ["Take profit", price(t.takeProfit, p)],
              [view.forex ? "Lots" : `Quantity (${view.instrument.quantityUnit})`, plain(t.quantity)],
              ...(view.crypto
                ? ([
                    ["Leverage", view.crypto.leverage != null ? `${plain(view.crypto.leverage)}×` : "—"],
                    ["Liquidation price", price(view.crypto.liquidationPrice, p)],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
          <p className="meta mt-2 normal-case">Times in {timeZone}.</p>
        </Block>

        <Block title="Result & costs">
          <Rows
            rows={[
              ["Gross P&L", money(t.grossPnl, cur, { signed: true })],
              [view.forex ? "Commission" : "Fees", money(t.commission ? -t.commission : 0, cur)],
              [view.forex ? "Swap" : "Funding", money(t.financing, cur, { signed: true })],
              ["Other costs", money(t.otherCosts ? -t.otherCosts : 0, cur)],
              ["Net P&L", <strong key="n">{money(t.netPnl, cur, { signed: true })}</strong>],
              ["P&L source", t.pnlSource === "calculated" ? "Calculated from prices" : t.pnlSource === "manual_net" ? "Broker's final P&L" : "Broker's gross P&L"],
              ...(view.forex ? ([["Pip value", money(view.forex.pipValue, cur)]] as [string, ReactNode][]) : []),
              ...(t.conversion ? ([["Conversion", `${t.conversion.from}→${t.conversion.to} at ${plain(t.conversion.rate)} (${t.conversion.method})`]] as [string, ReactNode][]) : []),
              ["MAE / MFE", t.mae != null || t.mfe != null ? `${money(t.mae, cur)} / ${money(t.mfe, cur)}` : "—"],
            ]}
          />
        </Block>

        <Block title="Strategy & analysis">
          <Rows
            rows={[
              ["Strategies", view.strategies.length ? view.strategies.map((s) => s.name).join(", ") : "—"],
              ["Entry model", t.entryModel || "—"],
              ["Market bias", t.marketBias || "—"],
              ["Timeframe", t.timeframe || "—"],
              ...(t.assetClass === "forex" ? ([["Session", t.session ? (SESSION_LABELS[t.session as ForexSession] ?? t.session) : "—"]] as [string, ReactNode][]) : []),
            ]}
          />
          <Prose label="Thesis" text={t.thesis} />
          <Prose label="Entry reasoning" text={t.entryReason} />
          <Prose label="Exit reasoning" text={t.exitReason} />
        </Block>

        <Block title="Psychology & execution">
          <Rows
            rows={[
              ["Followed the plan", t.planFollowed === "partial" ? "Partly" : t.planFollowed ? t.planFollowed[0].toUpperCase() + t.planFollowed.slice(1) : "—"],
              ["Followed the rules", t.followedRules === null ? "—" : t.followedRules ? "Yes" : "No"],
              ["Feeling before / during / after", [t.emotionBefore, t.emotionDuring, t.emotionAfter].map((e) => e || "—").join(" · ")],
              ["Execution", t.executionRating != null ? `${t.executionRating} / 5` : "—"],
              ["Discipline", t.disciplineRating != null ? `${t.disciplineRating} / 5` : "—"],
              ["Mistakes", view.mistakes.length ? view.mistakes.map((m) => m.name).join(", ") : "None tagged"],
            ]}
          />
        </Block>
      </div>

      {view.executions.length ? (
        <Block title="Fills">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule-soft">
                  <th className="label py-2">Side</th>
                  <th className="label py-2">Time</th>
                  <th className="label py-2 text-right">Price</th>
                  <th className="label py-2 text-right">Quantity</th>
                  <th className="label py-2 text-right">Fee</th>
                </tr>
              </thead>
              <tbody>
                {view.executions.map((e) => (
                  <tr key={e.id} className="border-b border-rule-soft">
                    <td className="py-2 capitalize">{e.side}</td>
                    <td className="py-2">{when(e.executedAt)}</td>
                    <td className="py-2 text-right font-mono tabular">{price(e.price, p)}</td>
                    <td className="py-2 text-right font-mono tabular">{plain(e.quantity)}</td>
                    <td className="py-2 text-right font-mono tabular">{plain(e.fee, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      ) : null}

      <Block title={`Screenshots${gallery.length ? ` (${gallery.length})` : ""}`}>
        <TradeMediaGallery images={gallery} />
      </Block>

      <Block title="Notes">
        {t.notes || t.lesson || t.privateNotes ? (
          <>
            <Prose label="Notes" text={t.notes} />
            <Prose label="Lesson" text={t.lesson} />
            <Prose label="Private notes" text={t.privateNotes} />
          </>
        ) : (
          <p className="text-sm text-muted">No notes.</p>
        )}
      </Block>
    </div>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="border-b border-rule-soft py-3 pr-4">
      <dt className="label text-muted">{label}</dt>
      <dd className={`mt-1 font-mono tabular text-lg ${strong ? "font-semibold text-ink" : "text-ink-2"}`}>{value}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-ink pt-3">
      <h2 className="label mb-3 text-ink">{title}</h2>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-rule-soft text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(8rem,40%)_1fr] gap-3 py-1.5">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Prose({ label, text }: { label: string; text: string }) {
  if (!text?.trim()) return null;
  return (
    <div className="mt-4">
      <p className="label mb-1 text-muted">{label}</p>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{text}</p>
    </div>
  );
}
