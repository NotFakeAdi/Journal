import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { StatGrid } from "@/components/journal/StatGrid";
import { formatDateKey, formatMoney, formatNumber, formatPercent, formatPips, formatR, formatTime, pnlClass, titleCase } from "@/components/journal/format";
import { MEDIA_KIND_LABELS, type AssetClass, type TradeMediaKind } from "@/lib/journal/constants";
import { getPublicTradeBySlug, type PublicTradeDetail } from "@/lib/journal/server/public";

const LABEL: Record<AssetClass, string> = { forex: "Forex", crypto: "Crypto" };

export async function loadTradeOr404(assetClass: AssetClass, slug: string): Promise<PublicTradeDetail> {
  const trade = await getPublicTradeBySlug(assetClass, slug);
  if (!trade) notFound();
  return trade;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="label border-b border-ink pb-3 text-ink">{title}</h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div>
      <dt className="label text-muted">{label}</dt>
      <dd className="voice-title mt-1 text-ink">{value}</dd>
    </div>
  );
}

export function TradeDetailPage({ assetClass, trade }: { assetClass: AssetClass; trade: PublicTradeDetail }) {
  const mediaByKind = new Map<string, PublicTradeDetail["media"]>();
  for (const m of trade.media) mediaByKind.set(m.kind, [...(mediaByKind.get(m.kind) ?? []), m]);

  return (
    <>
      <header className="container-page pt-7 md:pt-10">
        <Eyebrow>{LABEL[assetClass]} trade log</Eyebrow>
        <h1 className="headline mt-4 text-[2.4rem] leading-[0.98] sm:text-5xl">
          {trade.instrument} <span className={trade.direction === "long" ? "text-success" : "text-danger"}>{trade.direction === "long" ? "Long" : "Short"}</span>
        </h1>
        <p className="meta mt-3 normal-case tracking-normal text-muted">
          {formatDateKey(trade.tradeDate)} · opened {formatTime(trade.openedAt)}
          {trade.closedAt ? <> · closed {formatTime(trade.closedAt)}</> : null} · {trade.accountNickname}
          {trade.firmName ? <> ({trade.firmName})</> : null}
          {trade.phaseName ? <> · {trade.phaseName}</> : null}
        </p>
      </header>

      <div className="container-page">
        <Section title="Result">
          <StatGrid
            stats={[
              { label: "Net P&L", value: <span className={pnlClass(trade.netPnl)}>{formatMoney(trade.netPnl, trade.currency)}</span> },
              { label: "Gross P&L", value: formatMoney(trade.grossPnl, trade.currency) },
              { label: "R", value: formatR(trade.realizedR) },
              { label: "Commission", value: formatMoney(-trade.commission, trade.currency, false) },
              { label: "Financing", value: <span className={pnlClass(trade.financing)}>{formatMoney(trade.financing, trade.currency)}</span> },
              assetClass === "forex" ? { label: "Pips", value: formatPips(trade.pips) } : { label: "Leverage", value: trade.leverage ? `${trade.leverage}×` : "—" },
            ]}
          />
        </Section>

        <Section title="Execution">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Field label="Entry price" value={formatNumber(trade.entryPrice, 5)} />
            <Field label="Exit price" value={trade.exitPrice !== null ? formatNumber(trade.exitPrice, 5) : "Open"} />
            <Field label="Quantity" value={formatNumber(trade.quantity, 4)} />
            <Field label="Timeframe" value={trade.timeframe} />
          </dl>
        </Section>

        <Section title="Risk">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Field label="Stop loss" value={trade.stopLoss !== null ? formatNumber(trade.stopLoss, 5) : null} />
            <Field label="Take profit" value={trade.takeProfit !== null ? formatNumber(trade.takeProfit, 5) : null} />
            <Field label="Initial risk" value={trade.initialRisk !== null ? formatMoney(trade.initialRisk, trade.currency, false) : null} />
            <Field label="Risk %" value={formatPercent(trade.riskPct, 2)} />
            <Field label="Planned R:R" value={trade.plannedRr !== null ? `${trade.plannedRr.toFixed(2)}R` : null} />
          </dl>
        </Section>

        <Section title="Setup">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Field label="Strategy" value={trade.strategies.join(", ")} />
            <Field label="Setup" value={trade.setups.join(", ")} />
            {assetClass === "forex" ? <Field label="Session" value={trade.session ? titleCase(trade.session) : null} /> : null}
            <Field label="Market bias" value={trade.marketBias} />
            <Field label="Entry model" value={trade.entryModel} />
          </dl>
        </Section>

        <Section title="Plan &amp; psychology">
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Field label="Plan followed" value={trade.planFollowed ? titleCase(trade.planFollowed) : null} />
            <Field label="Rules followed" value={typeof trade.followedRules === "boolean" ? (trade.followedRules ? "Yes" : "No") : null} />
            <Field label="Before" value={trade.emotionBefore} />
            <Field label="During" value={trade.emotionDuring} />
            <Field label="After" value={trade.emotionAfter} />
            <Field label="Mistakes" value={trade.mistakes.join(", ")} />
          </dl>
        </Section>

        {trade.entryReason || trade.exitReason ? (
          <Section title="Reasoning">
            <div className="grid gap-6 sm:grid-cols-2">
              {trade.entryReason ? (
                <div>
                  <h3 className="label text-muted">Entry reason</h3>
                  <p className="mt-2 font-serif text-base leading-relaxed text-ink-2">{trade.entryReason}</p>
                </div>
              ) : null}
              {trade.exitReason ? (
                <div>
                  <h3 className="label text-muted">Exit reason</h3>
                  <p className="mt-2 font-serif text-base leading-relaxed text-ink-2">{trade.exitReason}</p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        {trade.notes || trade.lesson ? (
          <Section title="Notes &amp; lesson">
            <div className="grid gap-6 sm:grid-cols-2">
              {trade.notes ? (
                <div>
                  <h3 className="label text-muted">Notes</h3>
                  <p className="mt-2 font-serif text-base leading-relaxed text-ink-2">{trade.notes}</p>
                </div>
              ) : null}
              {trade.lesson ? (
                <div>
                  <h3 className="label text-muted">Lesson</h3>
                  <p className="mt-2 font-serif text-base leading-relaxed text-ink-2">{trade.lesson}</p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        {trade.media.length ? (
          <Section title="Screenshots">
            <div className="space-y-8">
              {[...mediaByKind.entries()].map(([kind, items]) => (
                <div key={kind}>
                  <h3 className="label text-muted">{MEDIA_KIND_LABELS[kind as TradeMediaKind] ?? titleCase(kind)}</h3>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((m, i) => (
                      <figure key={i} className="relative aspect-[4/3] overflow-hidden border border-rule-soft bg-paper-2">
                        <Image
                          src={m.media.url}
                          alt={m.media.alt || m.caption || `${trade.instrument} ${kind} screenshot`}
                          fill
                          sizes="(min-width: 1024px) 31vw, (min-width: 640px) 48vw, 100vw"
                          className="object-cover"
                          placeholder={m.media.blurDataUrl ? "blur" : "empty"}
                          blurDataURL={m.media.blurDataUrl ?? undefined}
                        />
                        {m.caption ? <figcaption className="meta absolute inset-x-0 bottom-0 bg-ink/80 p-2 normal-case tracking-normal text-paper">{m.caption}</figcaption> : null}
                      </figure>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        <nav aria-label="Trade navigation" className="mt-12 flex items-center justify-between gap-4 border-t border-ink pt-4">
          {trade.prev ? (
            <Link href={`/journal/${assetClass}/trades/${trade.prev.slug}`} className="label hover:text-accent">
              ← {formatDateKey(trade.prev.tradeDate)}
            </Link>
          ) : (
            <span className="label text-muted/50">← Earlier</span>
          )}
          <Link href={`/journal/${assetClass}/trades`} className="label text-ink-2 hover:text-accent">
            All trades
          </Link>
          {trade.next ? (
            <Link href={`/journal/${assetClass}/trades/${trade.next.slug}`} className="label hover:text-accent">
              {formatDateKey(trade.next.tradeDate)} →
            </Link>
          ) : (
            <span className="label text-muted/50">Later →</span>
          )}
        </nav>
      </div>
    </>
  );
}
