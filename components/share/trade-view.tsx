import type { ReactNode } from "react";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatMoney, formatNumber, formatPercent, formatPips, formatR, formatTime, pnlClass, titleCase } from "@/components/journal/format";
import { MEDIA_KIND_LABELS, SESSION_LABELS, type ForexSession, type TradeMediaKind } from "@/lib/journal/constants";
import type { SharedMedia, SharedTrade, SharedTradeNotes } from "@/lib/share/types";
import { GuestSection } from "./report-figures";
import { positionText, sizeInputText } from "@/components/app/trades/trade-position";

/** Read-only view of one shared trade. Notes and screenshots appear only when the share includes them. */
export function SharedTradeView({ title, trade, notes, media }: { title: string; trade: SharedTrade; notes: SharedTradeNotes | null; media: SharedMedia[] }) {
  const byKind = new Map<string, SharedMedia[]>();
  for (const m of media) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
  const price = (v: number | null) => (v === null ? null : formatNumber(v, trade.assetClass === "forex" ? 5 : 8));
  // Size line from the stored quantity; the typed size is shown as typed (display only).
  const sizeView = {
    assetClass: trade.assetClass,
    quantity: trade.quantity,
    entryPrice: trade.entryPrice,
    contractSize: null,
    quantityUnit: trade.quantityUnit,
    baseAsset: trade.baseAsset,
    sizeInput: trade.sizeInput ?? null,
  };
  const entryModels = trade.entryModels?.length ? trade.entryModels : trade.entryModel ? [trade.entryModel] : [];

  return (
    <article>
      <header>
        <p className="label text-muted">
          {trade.assetClass === "forex" ? "Forex" : "Crypto"} trade · {trade.accountLabel}
        </p>
        <h1 className="headline mt-3 text-[2.2rem] leading-[1] sm:text-5xl">
          {trade.instrument} <span className="text-ink-2">{trade.direction === "long" ? "Long" : "Short"}</span>
        </h1>
        {title && title !== trade.instrument ? <p className="mt-3 text-base text-ink-2">{title}</p> : null}
        <p className="meta mt-3 normal-case tracking-normal text-muted">
          {formatDateKey(trade.tradeDate)} · opened {formatTime(trade.openedAt)}
          {trade.closedAt ? <> · closed {formatTime(trade.closedAt)}</> : null}
          {trade.status !== "closed" ? <> · {titleCase(trade.status)}</> : null}
        </p>
      </header>

      <GuestSection title="Result">
        <StatGrid
          stats={[
            { label: "Net P&L", value: <Signed value={trade.netPnl}>{formatMoney(trade.netPnl, trade.currency)}</Signed>, sub: trade.currency },
            { label: "R", value: <Signed value={trade.realizedR}>{formatR(trade.realizedR)}</Signed> },
            { label: "Gross P&L", value: formatMoney(trade.grossPnl, trade.currency) },
            { label: "Commission", value: formatMoney(trade.commission ? -trade.commission : 0, trade.currency, false) },
            { label: trade.assetClass === "crypto" ? "Funding" : "Swap", value: formatMoney(trade.financing, trade.currency) },
            trade.assetClass === "forex" ? { label: "Pips", value: formatPips(trade.pips) } : { label: "Leverage", value: trade.leverage ? `${formatNumber(trade.leverage, 2)}×` : "—" },
          ]}
        />
      </GuestSection>

      <GuestSection title="Execution">
        <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          <Field label="Entry" value={price(trade.entryPrice)} />
          <Field label="Exit" value={trade.exitPrice !== null ? price(trade.exitPrice) : "Open"} />
          <Field label="Stop loss" value={price(trade.stopLoss)} />
          <Field label="Take profit" value={price(trade.takeProfit)} />
          <Field label="Quantity" value={trade.quantityUnit ? positionText(sizeView) : formatNumber(trade.quantity, 4)} />
          <Field label="Size as typed" value={sizeInputText(sizeView)?.replace(/^Entered as /, "") ?? null} />
          <Field label="Initial risk" value={trade.initialRisk !== null ? formatMoney(trade.initialRisk, trade.currency, false) : null} />
          <Field label="Risk" value={trade.riskPct !== null ? formatPercent(trade.riskPct, 2) : null} />
          <Field label="Planned R:R" value={trade.plannedRr !== null ? `${formatNumber(trade.plannedRr, 2)}R` : null} />
          <Field label="Timeframe" value={trade.timeframe} />
          <Field label="Context timeframes" value={trade.analysisTimeframes?.join(", ") || null} />
          <Field label="Session" value={trade.session ? (SESSION_LABELS[trade.session as ForexSession] ?? titleCase(trade.session)) : null} />
          {trade.otherCosts ? <Field label="Other costs" value={formatMoney(-trade.otherCosts, trade.currency, false)} /> : null}
        </dl>
      </GuestSection>

      <GuestSection title="Setup">
        <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          <Field label="Strategy" value={trade.strategies.join(", ") || "—"} />
          <Field label="Setup" value={trade.setups.join(", ") || "—"} />
          <Field label="Market bias" value={trade.marketBias} />
          <Field label={entryModels.length > 1 ? "Entry models" : "Entry model"} value={entryModels.join(", ")} />
          <Field label="Confluences" value={trade.confluences?.join(", ") || null} />
        </dl>
      </GuestSection>

      <GuestSection title="Psychology">
        <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          <Field label="Execution" value={trade.executionRating !== null ? `${trade.executionRating} / 5` : null} />
          <Field label="Discipline" value={trade.disciplineRating !== null ? `${trade.disciplineRating} / 5` : null} />
          <Field label="Plan followed" value={trade.planFollowed ? titleCase(trade.planFollowed) : null} />
          <Field label="Rules followed" value={typeof trade.followedRules === "boolean" ? (trade.followedRules ? "Yes" : "No") : null} />
          <Field label="Before" value={trade.emotionBefore} />
          <Field label="During" value={trade.emotionDuring} />
          <Field label="After" value={trade.emotionAfter} />
        </dl>
      </GuestSection>

      {notes && (notes.thesis || notes.entryReason || notes.exitReason || notes.notes || notes.lesson || notes.mistakes.length) ? (
        <GuestSection title="Notes">
          <div className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
            <Prose label="Thesis" text={notes.thesis} />
            <Prose label="Entry reasoning" text={notes.entryReason} />
            <Prose label="Exit reasoning" text={notes.exitReason} />
            <Prose label="Notes" text={notes.notes} />
            <Prose label="Lesson" text={notes.lesson} />
            {notes.mistakes.length ? <Prose label="Mistakes" text={notes.mistakes.join(", ")} /> : null}
          </div>
        </GuestSection>
      ) : null}

      {media.length ? (
        <GuestSection title="Screenshots">
          <div className="space-y-8">
            {[...byKind.entries()].map(([kind, items]) => (
              <div key={kind}>
                <h3 className="label text-muted">{MEDIA_KIND_LABELS[kind as TradeMediaKind] ?? titleCase(kind)}</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {items.map((m) => (
                    <figure key={m.url} className="border border-rule-soft bg-paper-2">
                      {/* Plain <img>: the image route checks the guest session, which next/image's optimiser would not carry. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={m.url}
                        alt={m.alt || m.caption || `${trade.instrument} ${kind} screenshot`}
                        width={m.width ?? undefined}
                        height={m.height ?? undefined}
                        loading="lazy"
                        decoding="async"
                        className="h-auto w-full"
                      />
                      {m.caption ? <figcaption className="meta border-t border-rule-soft px-3 py-2 normal-case tracking-normal text-ink-2">{m.caption}</figcaption> : null}
                    </figure>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </GuestSection>
      ) : null}
    </article>
  );
}

function Signed({ value, children }: { value: number | null | undefined; children: ReactNode }) {
  return <span className={pnlClass(value) + (value ? " font-medium" : "")}>{children}</span>;
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div>
      <dt className="label text-muted">{label}</dt>
      <dd className="voice-title mt-1 text-ink">{value}</dd>
    </div>
  );
}

function Prose({ label, text }: { label: string; text: string }) {
  if (!text) return null;
  return (
    <div>
      <h3 className="label text-muted">{label}</h3>
      <p className="mt-2 whitespace-pre-line text-base leading-relaxed text-ink-2">{text}</p>
    </div>
  );
}
