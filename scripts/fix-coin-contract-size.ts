/**
 * Fixes crypto instruments that are sized in coins but have a contract size
 * other than 1 (which makes notional, margin and risk wrong by that factor),
 * then re-saves their OPEN trades through the normal server recalculation.
 * Closed and cancelled trades are never touched.
 *
 *   npm run fix:coin-contracts                       # dry run: shows what would change
 *   npm run fix:coin-contracts -- --apply            # applies it
 *   npm run fix:coin-contracts -- --env-file=<file>  # against another database
 *
 * Trades sized by value (typed in USD) keep their value; trades typed in coins
 * keep their coins (see recalculateOpenTradesForInstrument).
 */
import "./_env";
import { and, eq, ne } from "drizzle-orm";

const APPLY = process.argv.includes("--apply");

async function main() {
  const { db, schema } = await import("@/db");
  const { recalculateOpenTradesForInstrument, getTradeDetail } = await import("@/lib/journal/server/trades");
  const i = schema.tjInstruments;
  const t = schema.tjTrades;
  const d = schema.tjCryptoDetails;
  // Coin-sized linear instruments whose contract size isn't 1, plus those whose OPEN trades saved a
  // different contract size of their own (the form's "contract size override").
  const coin = and(eq(i.assetClass, "crypto"), eq(i.quantityUnit, "coins"), eq(i.contractType, "linear"));
  const wrongInstrument = await db().select().from(i).where(and(coin, ne(i.contractSize, 1)));
  const wrongSnapshot = await db()
    .selectDistinct({ id: i.id })
    .from(t)
    .innerJoin(i, eq(i.id, t.instrumentId))
    .innerJoin(d, eq(d.tradeId, t.id))
    .where(and(coin, eq(t.status, "open"), ne(d.contractSize, 1)));
  const ids = new Set([...wrongInstrument.map((r) => r.id), ...wrongSnapshot.map((r) => r.id)]);
  const bad = ids.size ? (await db().select().from(i)).filter((r) => ids.has(r.id)) : [];

  if (!bad.length) {
    console.log("No coin-sized instruments with a contract size other than 1. Nothing to do.");
    return;
  }

  for (const inst of bad) {
    const open = await db().select({ id: t.id }).from(t).where(and(eq(t.instrumentId, inst.id), eq(t.status, "open")));
    const others = await db().select({ id: t.id }).from(t).where(and(eq(t.instrumentId, inst.id), ne(t.status, "open")));
    console.log(`\n${inst.symbol}: contract size ${inst.contractSize} → 1 (unit: coins). ${open.length} open trade(s), ${others.length} closed/cancelled left as saved.`);
    for (const { id } of open) {
      const det = await getTradeDetail(id);
      if (!det) continue;
      const dd = det;
      const qty = dd.trade.quantity;
      const entry = dd.trade.entryPrice;
      const stop = dd.trade.stopLoss;
      const lev = dd.crypto?.leverage ?? null;
      const typedInValue = dd.trade.sizeInput?.unit === "quote";
      const newQty = typedInValue && dd.trade.sizeInput ? dd.trade.sizeInput.amount / dd.trade.sizeInput.price : qty;
      const notional = newQty * entry;
      console.log(
        `  ${dd.trade.slug}: ${qty} → ${typedInValue ? `${newQty} (kept the typed ${dd.trade.sizeInput!.amount} ${dd.trade.sizeInput!.currency})` : `${qty} ${inst.baseAsset} (typed in coins, kept)`}` +
          `\n    now: risk ${dd.trade.initialRisk ?? "—"}, margin ${dd.crypto?.marginUsed ?? "—"}` +
          `\n    after: notional ≈ ${notional.toFixed(2)}, margin ≈ ${lev ? (notional / lev).toFixed(2) : "— (no leverage)"}, risk ≈ ${stop ? (Math.abs(entry - stop) * newQty).toFixed(2) : "— (no stop)"}`,
      );
    }
    if (APPLY) {
      if (inst.contractSize !== 1) await db().update(i).set({ contractSize: 1 }).where(eq(i.id, inst.id));
      const r = await recalculateOpenTradesForInstrument(inst.id);
      console.log(`  Applied: contract size 1; ${r.changed} of ${r.openTrades} open trade(s) recalculated (${r.rederivedFromValue} kept their typed value).`);
    }
  }
  if (!APPLY) console.log("\nDry run. Re-run with --apply to make these changes.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await (globalThis as { __journalPool?: { end(): Promise<void> } }).__journalPool?.end();
  });
