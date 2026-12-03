import type { ReactNode } from "react";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatMoney, formatNumber, formatPercent, formatPips, formatR, formatTime, pnlClass, titleCase } from "@/components/journal/format";
import { sizeInputText } from "@/components/app/trades/trade-position";
import { MEDIA_KIND_LABELS, SESSION_LABELS, type ForexSession, type TradeMediaKind } from "@/lib/journal/constants";
import type { SharedMedia, SharedTrade } from "@/lib/share/types";
import { GuestSection } from "./report-figures";

const has = <T,>(v: T | undefined): v is T => v !== undefined;

function trimmed(v: number): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 8 });
}

/**
 * Read-only view of one shared trade. Renders only what the projection put in
 * the object: a category the share does not grant has no keys, so its
 * section is simply not there.
 */
export function SharedTradeView({ title, trade, media }: { title: string; trade: SharedTrade; media?: SharedMedia[] }) {
  const byKind = new Map<string, SharedMedia[]>();
  for (const m of media ?? []) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
  const price = (v: number | null | undefined) => (v === null || v === undefined ? null : formatNumber(v, trade.assetClass === "forex" ? 5 : 8));
  const currency = trade.currency ?? "";
  const kind = trade.assetClass === "forex" ? "Forex" : "Crypto";

  const resultStats = [
    ...(has(trade.netPnl) ? [{ label: "Net P&L", value: <Signed value={trade.netPnl}>{formatMoney(trade.netPnl, currency)}</Signed>, sub: currency }] : []),
    ...(has(trade.realizedR) ? [{ label: "R", value: <Signed value={trade.realizedR}>{formatR(trade.realizedR)}</Signed> }] : []),
    ...(has(trade.grossPnl) ? [{ label: "Gross P&L", value: formatMoney(trade.grossPnl, currency) }] : []),
    ...(has(trade.commission) ? [{ label: "Commission", value: formatMoney(trade.commission ? -trade.commission : 0, currency, false) }] : []),
    ...(has(trade.financing) ? [{ label: trade.assetClass === "crypto" ? "Funding" : "Swap", value: formatMoney(trade.financing, currency) }] : []),
    ...(trade.assetClass === "forex" && has(trade.pips) ? [{ label: "Pips", value: formatPips(trade.pips) }] : []),
    ...(trade.assetClass === "crypto" && has(trade.leverage) ? [{ label: "Leverage", value: trade.leverage ? `${formatNumber(trade.leverage, 2)}×` : "—" }] : []),
  ];

  const sizeText = has(trade.quantity)
    ? `${trimmed(trade.quantity)} ${trade.quantityLabel ?? ""}`.trim() + (trade.notional ? ` (≈ ${formatNumber(trade.notional.amount, 2)} ${trade.notional.currency})` : "")
    : null;
  const typed = has(trade.sizeInput)
    ? (sizeInputText({ assetClass: trade.assetClass, quantity: trade.quantity ?? 0, entryPrice: trade.entryPrice ?? Number.NaN, contractSize: null, sizeInput: trade.sizeInput })?.replace(/^Entered as /, "") ?? null)
    : null;

  const execution = [
    <Field key="entry" label="Entry" value={has(trade.entryPrice) ? price(trade.entryPrice) : null} />,
    <Field key="exit" label="Exit" value={has(trade.exitPrice) ? (trade.exitPrice !== null ? price(trade.exitPrice) : "Open") : null} />,
    <Field key="stop" label="Stop loss" value={price(trade.stopLoss)} />,
    <Field key="tp" label="Take profit" value={price(trade.takeProfit)} />,
    <Field key="qty" label="Quantity" value={sizeText} />,
    <Field key="typed" label="Size as typed" value={typed} />,
    <Field key="risk" label="Initial risk" value={trade.initialRisk !== null && has(trade.initialRisk) ? formatMoney(trade.initialRisk, currency, false) : null} />,
    <Field key="riskpct" label="Risk" value={trade.riskPct !== null && has(trade.riskPct) ? formatPercent(trade.riskPct, 2) : null} />,
    <Field key="rr" label="Planned R:R" value={trade.plannedRr !== null && has(trade.plannedRr) ? `${formatNumber(trade.plannedRr, 2)}R` : null} />,
    <Field key="session" label="Session" value={trade.session ? (SESSION_LABELS[trade.session as ForexSession] ?? titleCase(trade.session)) : null} />,
    trade.otherCosts ? <Field key="other" label="Other costs" value={formatMoney(-trade.otherCosts, currency, false)} /> : null,
  ];
  const showExecution = [trade.entryPrice, trade.quantity, trade.initialRisk, trade.riskPct, trade.plannedRr, trade.session].some((v) => v !== undefined && v !== null);

  const showSetup = has(trade.strategies) || has(trade.thesis);
  const showPsychology = has(trade.emotionBefore) || has(trade.disciplineRating) || has(trade.executionRating);
  const prose = [trade.entryReason, trade.exitReason, trade.notes, trade.lesson].some((t) => !!t) || !!trade.mistakes?.length;

  return (
    <article>
      <header>
        <p className="label text-muted">
          {kind} trade{trade.accountLabel ? ` · ${trade.accountLabel}` : ""}
        </p>
        <h1 className="headline mt-3 text-[2.2rem] leading-[1] sm:text-5xl">
          {trade.instrument ?? title}
          {trade.direction ? <span className="text-ink-2"> {trade.direction === "long" ? "Long" : "Short"}</span> : null}
        </h1>
        {trade.instrument && title && title !== trade.instrument ? <p className="mt-3 text-base text-ink-2">{title}</p> : null}
        {trade.tradeDate ? (
          <p className="meta mt-3 normal-case tracking-normal text-muted">
            {formatDateKey(trade.tradeDate)}
            {trade.openedAt ? <> · opened {formatTime(trade.openedAt)}</> : null}
            {trade.closedAt ? <> · closed {formatTime(trade.closedAt)}</> : null}
            {trade.status && trade.status !== "closed" ? <> · {titleCase(trade.status)}</> : null}
          </p>
        ) : null}
      </header>

      {resultStats.length ? (
        <GuestSection title="Result">
          <StatGrid stats={resultStats} />
        </GuestSection>
      ) : null}

      {showExecution ? (
        <GuestSection title="Execution">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">{execution}</dl>
        </GuestSection>
      ) : null}

      {showSetup ? (
        <GuestSection title="Setup">
          {has(trade.strategies) ? (
            <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
              <Field label="Strategy" value={trade.strategies.join(", ") || "—"} />
              <Field label="Setup" value={trade.setups?.join(", ") || "—"} />
              <Field label="Market bias" value={trade.marketBias} />
              <Field label={(trade.entryModels?.length ?? 0) > 1 ? "Entry models" : "Entry model"} value={trade.entryModels?.join(", ")} />
              <Field label="Timeframe" value={trade.timeframe} />
              <Field label="Context timeframes" value={trade.analysisTimeframes?.join(", ") || null} />
              <Field label="Confluences" value={trade.confluences?.join(", ") || null} />
            </dl>
          ) : null}
          {trade.thesis ? (
            <div className="mt-7">
              <Prose label="Thesis" text={trade.thesis} />
            </div>
          ) : null}
        </GuestSection>
      ) : null}

      {showPsychology ? (
        <GuestSection title="Psychology and discipline">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Field label="Execution" value={trade.executionRating !== null && has(trade.executionRating) ? `${trade.executionRating} / 5` : null} />
            <Field label="Discipline" value={trade.disciplineRating !== null && has(trade.disciplineRating) ? `${trade.disciplineRating} / 5` : null} />
            <Field label="Plan followed" value={trade.planFollowed ? titleCase(trade.planFollowed) : null} />
            <Field label="Rules followed" value={typeof trade.followedRules === "boolean" ? (trade.followedRules ? "Yes" : "No") : null} />
            <Field label="Before" value={trade.emotionBefore} />
            <Field label="During" value={trade.emotionDuring} />
            <Field label="After" value={trade.emotionAfter} />
          </dl>
        </GuestSection>
      ) : null}

      {prose ? (
        <GuestSection title="Notes">
          <div className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
            <Prose label="Entry reasoning" text={trade.entryReason} />
            <Prose label="Exit reasoning" text={trade.exitReason} />
            <Prose label="Notes" text={trade.notes} />
            <Prose label="Lesson" text={trade.lesson} />
            {trade.mistakes?.length ? <Prose label="Mistakes" text={trade.mistakes.join(", ")} /> : null}
          </div>
        </GuestSection>
      ) : null}

      {byKind.size ? (
        <GuestSection title="Screenshots">
          <div className="space-y-8">
            {[...byKind.entries()].map(([mediaKind, items]) => (
              <div key={mediaKind}>
                <h3 className="label text-muted">{MEDIA_KIND_LABELS[mediaKind as TradeMediaKind] ?? titleCase(mediaKind)}</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {items.map((m) => (
                    <figure key={m.url} className="border border-rule-soft bg-paper-2">
                      {/* Plain <img>: the image route checks the session, which next/image's optimiser would not carry. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={m.url}
                        alt={m.alt || m.caption || `${trade.instrument ?? kind} ${mediaKind} screenshot`}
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

      {!resultStats.length && !showExecution && !showSetup && !showPsychology && !prose && !byKind.size ? (
        <p className="mt-10 text-sm text-muted">This share shows only the title.</p>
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

function Prose({ label, text }: { label: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <div>
      <h3 className="label text-muted">{label}</h3>
      <p className="mt-2 whitespace-pre-line text-base leading-relaxed text-ink-2">{text}</p>
    </div>
  );
}
