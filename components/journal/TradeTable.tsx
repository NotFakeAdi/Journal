import Link from "next/link";
import type { JournalTradeFact } from "@/lib/journal/server/facts";
import { formatDateKey, formatMoney, formatNumber, formatPips, formatR, pnlClass } from "./format";

/**
 * Trade log table. Scrolls horizontally inside its own container on narrow
 * screens instead of widening the page. `variant` swaps the pips column
 * (forex) for a quantity/leverage column (crypto).
 */
export function TradeTable({
  trades,
  variant,
  tradeHref,
  showAccount = false,
}: {
  trades: JournalTradeFact[];
  variant: "forex" | "crypto";
  tradeHref: (slug: string) => string;
  showAccount?: boolean;
}) {
  if (!trades.length) return <p className="meta text-muted">No published trades yet.</p>;
  return (
    <div className="overflow-x-auto border border-rule-soft">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead>
          <tr className="label border-b border-rule-soft bg-paper-2/60 text-muted">
            <th scope="col" className="p-2.5 text-left">Date</th>
            <th scope="col" className="p-2.5 text-left">Instrument</th>
            <th scope="col" className="p-2.5 text-left">Dir</th>
            <th scope="col" className="p-2.5 text-right">Entry → exit</th>
            <th scope="col" className="p-2.5 text-right">{variant === "forex" ? "Pips" : "Qty"}</th>
            {showAccount ? <th scope="col" className="p-2.5 text-left">Account</th> : null}
            <th scope="col" className="p-2.5 text-left">Setup</th>
            <th scope="col" className="p-2.5 text-right">Net</th>
            <th scope="col" className="p-2.5 text-right">R</th>
          </tr>
        </thead>
        <tbody className="motion-rows">
          {trades.map((t) => (
            <tr key={t.id} className="border-b border-rule-soft last:border-b-0 hover:bg-paper-2/40">
              <td className="meta tabular whitespace-nowrap p-2.5 normal-case tracking-normal text-muted">{formatDateKey(t.tradeDate)}</td>
              <td className="voice-title p-2.5 text-ink">
                <Link href={tradeHref(t.slug)} className="hover:text-accent hover:underline">
                  {t.instrument}
                </Link>
              </td>
              <td className="p-2.5">
                <span className={`label ${t.direction === "long" ? "text-success" : "text-danger"}`}>{t.direction === "long" ? "Long" : "Short"}</span>
              </td>
              <td className="meta tabular whitespace-nowrap p-2.5 text-right normal-case tracking-normal text-ink-2">
                {formatNumber(t.entryPrice, 5)} → {t.exitPrice !== null ? formatNumber(t.exitPrice, 5) : "—"}
              </td>
              <td className="meta tabular whitespace-nowrap p-2.5 text-right normal-case tracking-normal text-ink-2">
                {variant === "forex" ? formatPips(t.pips) : formatNumber(t.quantity, 4)}
              </td>
              {showAccount ? <td className="meta p-2.5 normal-case tracking-normal text-muted">{t.accountNickname}</td> : null}
              <td className="meta p-2.5 normal-case tracking-normal text-muted">{t.setups.join(", ") || (t.strategies ?? []).join(", ") || "—"}</td>
              <td className={`meta tabular whitespace-nowrap p-2.5 text-right normal-case tracking-normal ${pnlClass(t.net)}`}>{formatMoney(t.net, t.currency)}</td>
              <td className={`meta tabular whitespace-nowrap p-2.5 text-right normal-case tracking-normal ${pnlClass(t.r ?? t.net)}`}>{formatR(t.r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
