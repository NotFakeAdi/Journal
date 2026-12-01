import { notFound } from "next/navigation";
import { TradeActions } from "@/components/app/trades/trade-actions";
import { ShareButton } from "@/components/share/share-button";
import { TradeDetailView } from "@/components/app/trades/trade-detail-view";
import { TradeForm } from "@/components/app/trades/trade-form";
import { tradeDetailToFormInitial } from "@/components/app/trades/trade-form-types";
import { LinkButton } from "@/components/ui/link-button";
import { PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { loadJournalSettings } from "@/lib/journal/server/common";
import { loadTradeOptions } from "@/lib/journal/server/trade-options";
import { getTradeView } from "@/lib/journal/server/trades";
import { getMediaByIds } from "@/lib/media/service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shared body of /forex/trades/[id] and /crypto/trades/[id]: the read view, or the form with ?edit=1. */
export async function TradeDetailPage({ assetClass, id, edit }: { assetClass: "forex" | "crypto"; id: string; edit: boolean }) {
  await requireOwnerPage();
  if (!UUID.test(id)) notFound();
  const view = await getTradeView(id);
  if (!view || view.trade.assetClass !== assetClass) notFound();
  const t = view.trade;
  const media = await getMediaByIds(view.media.map((m) => m.mediaId));
  const title = `${view.instrument.symbol} ${t.direction} · ${t.tradeDate}`;
  const eyebrow = assetClass === "forex" ? "Forex trade" : "Crypto trade";

  if (edit) {
    const options = await loadTradeOptions(assetClass);
    // Keep the trade's own pair/instrument selectable even if it has since been deactivated.
    if (!options.instruments.some((i) => i.id === view.instrument.id)) options.instruments = [...options.instruments, view.instrument];
    return (
      <div className="space-y-6">
        <PageHeader eyebrow={eyebrow} title={`Edit ${title}`} />
        <TradeForm
          assetClass={assetClass}
          initial={tradeDetailToFormInitial(view)}
          options={options}
          initialMedia={[...media.values()]}
          cancelHref={`/${assetClass}/trades/${id}`}
        />
      </div>
    );
  }

  const settings = await loadJournalSettings();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        description={t.thesis || undefined}
        actions={
          <>
            <LinkButton size="sm" variant="ghost" href="/trades">
              ← All trades
            </LinkButton>
            <ShareButton resourceType="trade" resourceId={id} defaultTitle={title} />
            <TradeActions id={id} assetClass={assetClass} />
          </>
        }
      />
      <TradeDetailView view={view} media={media} timeZone={settings.timeZone} />
    </div>
  );
}
