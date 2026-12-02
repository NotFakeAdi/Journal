import Link from "next/link";
import { formatDateKey, formatMoney, formatNumber, formatR } from "@/components/journal/format";
import { Button, Notice, Select } from "@/components/ui/ui";
import { ASSET_CLASS_LABELS, MEDIA_KIND_LABELS, type TradeMediaKind } from "@/lib/journal/constants";
import { loadCompareNames, loadRecentTradesForCompare } from "@/lib/journal/server/analytics";
import { getTradeDetail, type TradeDetail } from "@/lib/journal/server/trades";
import { positionText, sizeInputText, type PositionInput } from "@/components/app/trades/trade-position";

export type CompareSearchParams = { a?: string; b?: string };

/**
 * Picks two trades (searchable — the native <select> jumps to a typed
 * match) and lays them out side by side: setup, context, prices, ratings,
 * R/P&L, psychology, mistakes, notes and screenshot thumbnails. Pulls the
 * raw row from trades.ts' getTradeDetail (not loadTradeFacts) because it's
 * the only reader that has ratings, MAE/MFE, psychology and media.
 */
export async function ComparePageBody({ searchParams }: { searchParams: CompareSearchParams }) {
  const recent = await loadRecentTradesForCompare();

  return (
    <div className="space-y-8">
      <form method="get" action="/compare" className="flex flex-wrap items-end gap-3 border border-rule-soft bg-paper-2 p-3">
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Trade A</span>
          <Select name="a" defaultValue={searchParams.a ?? ""} className="h-9 w-80">
            <option value="">Choose a trade…</option>
            {recent.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="meta">Trade B</span>
          <Select name="b" defaultValue={searchParams.b ?? ""} className="h-9 w-80">
            <option value="">Choose a trade…</option>
            {recent.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" variant="primary" size="sm">
          Compare
        </Button>
      </form>

      {!searchParams.a || !searchParams.b ? (
        <Notice tone="info">Pick two trades above to compare them side by side.</Notice>
      ) : (
        <Comparison aId={searchParams.a} bId={searchParams.b} />
      )}
    </div>
  );
}

async function Comparison({ aId, bId }: { aId: string; bId: string }) {
  const [a, b] = await Promise.all([getTradeDetail(aId), getTradeDetail(bId)]);
  if (!a || !b) return <Notice tone="error">One of those trades no longer exists.</Notice>;

  const names = await loadCompareNames({
    instrumentIds: [...new Set([a.trade.instrumentId, b.trade.instrumentId])],
    accountIds: [...new Set([a.trade.accountId, b.trade.accountId])],
    strategyIds: [...new Set([...a.strategyIds, ...b.strategyIds])],
    tagIds: [...new Set([...a.mistakeTagIds, ...b.mistakeTagIds])],
    phaseIds: [...new Set([a.trade.phaseId, b.trade.phaseId].filter((x): x is string => Boolean(x)))],
  });

  return (
    <div className="grid gap-px overflow-hidden border border-ink bg-ink sm:grid-cols-2">
      {[a, b].map((detail) => (
        <div key={detail.trade.id} className="space-y-6 bg-paper p-5">
          <Header detail={detail} names={names} />
          <Rows rows={marketContextRows(detail, names)} title="Market context" />
          <Rows rows={pricesRows(detail, names)} title="Entry / exit / stop / target" />
          <Rows rows={ratingRows(detail)} title="Execution &amp; discipline" />
          <Rows rows={resultRows(detail)} title="Result" />
          <Rows rows={psychologyRows(detail)} title="Psychology" />
          <MistakesAndNotes detail={detail} names={names} />
          <Media detail={detail} />
        </div>
      ))}
    </div>
  );
}

function Header({ detail, names }: { detail: TradeDetail; names: Awaited<ReturnType<typeof loadCompareNames>> }) {
  const account = names.accounts.get(detail.trade.accountId);
  return (
    <div className="border-b border-rule-soft pb-3">
      <p className="label text-muted">{ASSET_CLASS_LABELS[detail.trade.assetClass as "forex" | "crypto"]}</p>
      <p className="headline text-xl">
        <Link href={`/${detail.trade.assetClass}/trades/${detail.trade.id}`} className="hover:underline">
          {names.instruments.get(detail.trade.instrumentId) ?? detail.trade.instrumentId}
        </Link>
      </p>
      <p className="meta mt-1 text-muted">
        {formatDateKey(detail.trade.tradeDate)} · {detail.trade.direction === "long" ? "Long" : "Short"} · {account?.nickname ?? "—"}
        {detail.trade.phaseId ? ` · ${names.phases.get(detail.trade.phaseId) ?? ""}` : ""}
      </p>
    </div>
  );
}

function Rows({ title, rows }: { title: string; rows: { label: string; value: string }[] }) {
  if (!rows.some((r) => r.value !== "—")) return null;
  return (
    <div>
      <p className="label text-muted">{title}</p>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="meta">{r.label}</dt>
            <dd className="font-mono tabular text-ink">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function marketContextRows(detail: TradeDetail, names: Awaited<ReturnType<typeof loadCompareNames>>) {
  const { trade, strategyIds } = detail;
  const strategyNames = strategyIds.map((id) => names.strategies.get(id)).filter((s): s is { name: string; kind: string } => Boolean(s));
  return [
    { label: "Setup/strategy", value: strategyNames.map((s) => s.name).join(", ") || "—" },
    { label: "Bias", value: trade.marketBias || "—" },
    { label: "Execution timeframe", value: trade.timeframe || "—" },
    { label: "Context timeframes", value: trade.analysisTimeframes?.join(", ") || "—" },
    { label: "Session", value: trade.session ?? "—" },
    { label: "Entry models", value: (trade.entryModels?.length ? trade.entryModels : trade.entryModel ? [trade.entryModel] : []).join(", ") || "—" },
    { label: "Confluences", value: trade.confluences?.join(", ") || "—" },
  ];
}

function pricesRows(detail: TradeDetail, names: Awaited<ReturnType<typeof loadCompareNames>>) {
  const { trade } = detail;
  const spec = names.instrumentSpecs.get(trade.instrumentId);
  const position: PositionInput = {
    assetClass: trade.assetClass,
    quantity: trade.quantity,
    entryPrice: trade.entryPrice,
    contractSize: detail.crypto?.contractSize ?? detail.forex?.contractSize ?? null,
    contractType: detail.crypto?.contractType ?? "linear",
    leverage: detail.crypto?.leverage ?? null,
    quantityUnit: spec?.quantityUnit,
    baseAsset: spec?.baseAsset,
    quoteCurrency: spec?.quoteCurrency,
    pricePrecision: spec?.pricePrecision,
    sizeInput: trade.sizeInput,
  };
  return [
    { label: "Position", value: positionText(position) },
    ...(trade.sizeInput ? [{ label: "Size as typed", value: sizeInputText(position)?.replace(/^Entered as /, "") ?? "—" }] : []),
    { label: "Entry", value: formatNumber(trade.entryPrice, 5) },
    { label: "Exit", value: trade.exitPrice === null ? "—" : formatNumber(trade.exitPrice, 5) },
    { label: "Stop", value: trade.stopLoss === null ? "—" : formatNumber(trade.stopLoss, 5) },
    { label: "Target", value: trade.takeProfit === null ? "—" : formatNumber(trade.takeProfit, 5) },
    { label: "Quantity", value: formatNumber(trade.quantity, 4) },
    { label: "MAE / MFE", value: `${trade.mae === null ? "—" : formatNumber(trade.mae)} / ${trade.mfe === null ? "—" : formatNumber(trade.mfe)}` },
  ];
}

function ratingRows(detail: TradeDetail) {
  const { trade } = detail;
  return [
    { label: "Execution rating", value: trade.executionRating === null ? "—" : `${trade.executionRating}/5` },
    { label: "Discipline rating", value: trade.disciplineRating === null ? "—" : `${trade.disciplineRating}/5` },
    { label: "Plan followed", value: trade.planFollowed ?? "—" },
    { label: "Followed rules", value: trade.followedRules === null ? "—" : trade.followedRules ? "Yes" : "No" },
  ];
}

function resultRows(detail: TradeDetail) {
  const { trade } = detail;
  return [
    { label: "Net P&L", value: trade.netPnl === null ? "—" : formatMoney(trade.netPnl, trade.currency) },
    { label: "R", value: formatR(trade.realizedR) },
    { label: "Planned R:R", value: trade.plannedRr === null ? "—" : String(trade.plannedRr) },
    { label: "Commission / financing", value: `${formatNumber(trade.commission)} / ${formatNumber(trade.financing)}` },
  ];
}

function psychologyRows(detail: TradeDetail) {
  const { trade } = detail;
  return [
    { label: "Before", value: trade.emotionBefore || "—" },
    { label: "During", value: trade.emotionDuring || "—" },
    { label: "After", value: trade.emotionAfter || "—" },
  ];
}

function MistakesAndNotes({ detail, names }: { detail: TradeDetail; names: Awaited<ReturnType<typeof loadCompareNames>> }) {
  const mistakes = detail.mistakeTagIds.map((id) => names.tags.get(id)).filter((m): m is string => Boolean(m));
  return (
    <div className="space-y-3">
      <div>
        <p className="label text-muted">Mistakes</p>
        <p className={`mt-1 text-sm ${mistakes.length ? "text-danger" : "text-muted"}`}>{mistakes.join(", ") || "None tagged"}</p>
      </div>
      {detail.trade.notes ? (
        <div>
          <p className="label text-muted">Notes</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{detail.trade.notes}</p>
        </div>
      ) : null}
      {detail.trade.lesson ? (
        <div>
          <p className="label text-muted">Lesson</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{detail.trade.lesson}</p>
        </div>
      ) : null}
    </div>
  );
}

function Media({ detail }: { detail: TradeDetail }) {
  if (!detail.media.length) return null;
  return (
    <div>
      <p className="label text-muted">Screenshots</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {detail.media.map((m) => (
          <Link key={m.mediaId} href={`/${detail.trade.assetClass}/trades/${detail.trade.id}`} className="block border border-rule-soft hover:border-ink" title={MEDIA_KIND_LABELS[m.kind as TradeMediaKind] ?? m.kind}>
            {/* /media/<id> needs the owner cookie, which next/image's optimiser doesn't forward. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/media/${m.mediaId}`} alt={m.caption || MEDIA_KIND_LABELS[m.kind as TradeMediaKind] || "Trade screenshot"} className="aspect-square w-full object-cover" />
          </Link>
        ))}
      </div>
    </div>
  );
}
