"use client";

/**
 * Shared trade form for EURUSD and crypto trades. The asset-specific bits
 * (instrument picker, leverage/fees for crypto; session/pips for forex) are
 * conditional on `assetClass`; everything else (setup, psychology, notes,
 * screenshots, fills) is identical. The live calculation panel runs the same
 * pure calc/* functions the server uses, so what you see here is what gets
 * saved — the server still recomputes and persists the authoritative numbers.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  archiveTradeAction,
  createCryptoTradeAction,
  createForexTradeAction,
  deleteTradeAction,
  duplicateTradeAction,
  publishTradeAction,
  restoreTradeAction,
  unpublishTradeAction,
  updateCryptoTradeAction,
  updateForexTradeAction,
} from "@/lib/journal/actions/trades";
import { createMistakeTagAction } from "@/lib/journal/actions/tags";
import { createCryptoInstrumentAction } from "@/lib/journal/actions/instruments";
import { calculateCrypto, feeFromRate, guessCryptoPair, type CryptoSpec } from "@/lib/journal/calc/crypto";
import { grossFromNet } from "@/lib/journal/calc/common";
import { calculateForex, EURUSD_SPEC, type ForexSpec } from "@/lib/journal/calc/forex";
import { round } from "@/lib/journal/calc/common";
import {
  FOREX_SESSIONS,
  MEDIA_KIND_LABELS,
  MEDIA_KINDS,
  PLAN_FOLLOWED,
  SESSION_LABELS,
  TIMEFRAMES,
  type TradeMediaKind,
} from "@/lib/journal/constants";
import type { TradeOptions } from "@/lib/journal/server/trade-options";
import type { MediaItem } from "@/lib/media/service";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Checkbox, ConfirmDialog, Field, Input, Notice, Panel, Select, Textarea } from "@/components/ui/ui";
import type { FillRow, TradeFormInitial } from "./trade-form-types";

export type { FillRow, TradeFormInitial, TradeMediaRow } from "./trade-form-types";

const num = (s: string): number | undefined => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) ? n : undefined;
};

function toIsoOrNull(local: string): string | null {
  if (!local) return null;
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function TradeForm({
  assetClass,
  initial,
  options,
  forexInstrument,
  initialMedia,
  initialPublication = "draft",
}: {
  assetClass: "forex" | "crypto";
  initial: TradeFormInitial;
  options: TradeOptions;
  forexInstrument: { id: string; symbol: string; baseAsset: string; quoteCurrency: string; contractSize: number; pipSize: number | null; commissionPerLot: number | null } | null;
  initialMedia: MediaItem[];
  initialPublication?: "draft" | "published" | "archived";
}) {
  const router = useRouter();
  const toast = useToast();
  // A new trade on a preselected account starts in that account's active phase.
  const [form, setForm] = useState(() => {
    if (initial.phaseId || !initial.accountId) return initial;
    const active = options.accounts.find((a) => a.id === initial.accountId)?.phases.find((p) => p.status === "active");
    return active ? { ...initial, phaseId: active.id } : initial;
  });
  const [mediaMap, setMediaMap] = useState<Record<string, MediaItem>>(() => Object.fromEntries(initialMedia.map((m) => [m.id, m])));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [newSymbol, setNewSymbol] = useState("");
  const [addingSymbol, setAddingSymbol] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const [publication, setPublication] = useState(initialPublication);
  const [lifecyclePending, startLifecycle] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isEdit = !!initial.id;

  function set<K extends keyof TradeFormInitial>(key: K, value: TradeFormInitial[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  const account = options.accounts.find((a) => a.id === form.accountId);
  const selectedInstrument = assetClass === "crypto" ? options.instruments.find((i) => i.id === form.instrumentId) : null;
  const accountCurrency = account?.currency ?? "USD";
  const needsForexRate = assetClass === "forex" && accountCurrency !== "EUR" && accountCurrency !== "USD";

  /* ------------------------------ Live calc ------------------------------ */
  const calc = (() => {
    if (assetClass === "forex") {
      const spec: ForexSpec = forexInstrument
        ? { baseCurrency: forexInstrument.baseAsset, quoteCurrency: forexInstrument.quoteCurrency, contractSize: forexInstrument.contractSize, pipSize: forexInstrument.pipSize ?? EURUSD_SPEC.pipSize }
        : EURUSD_SPEC;
      return calculateForex(
        {
          direction: form.direction,
          entry: num(form.entryPrice) ?? 0,
          exit: num(form.exitPrice),
          stop: num(form.stopLoss),
          target: num(form.takeProfit),
          lots: num(form.quantity) ?? 0,
          accountCurrency,
          balanceAtEntry: num(form.balanceAtEntry),
          commission: num(form.commission),
          swap: num(form.swap),
          otherCosts: num(form.otherCosts),
          quoteToAccountRate: num(form.quoteToAccountRate),
          manualGross:
            form.pnlSource === "manual"
              ? num(form.manualGross)
              : form.pnlSource === "manual_net" && num(form.manualGross) !== null
                ? grossFromNet(num(form.manualGross) as number, { commission: num(form.commission), financing: num(form.swap), otherCosts: num(form.otherCosts) })
                : null,
          manualRisk: form.riskBasis === "manual" ? num(form.manualRisk) : null,
        },
        spec,
      );
    }
    if (!selectedInstrument) return null;
    const spec: CryptoSpec = {
      marketType: selectedInstrument.marketType as CryptoSpec["marketType"],
      contractType: selectedInstrument.contractType as CryptoSpec["contractType"],
      baseAsset: selectedInstrument.baseAsset,
      quoteCurrency: selectedInstrument.quoteCurrency,
      settlementCurrency: selectedInstrument.settlementCurrency,
      contractSize: num(form.contractSize) ?? selectedInstrument.contractSize,
      makerFeeRate: selectedInstrument.makerFeeRate,
      takerFeeRate: selectedInstrument.takerFeeRate,
    };
    const enteredFees = num(form.makerFees) !== undefined || num(form.takerFees) !== undefined ? round((num(form.makerFees) ?? 0) + (num(form.takerFees) ?? 0)) : num(form.fees);
    return {
      spec,
      result: calculateCrypto(
        {
          direction: form.direction,
          entry: num(form.entryPrice) ?? 0,
          exit: num(form.exitPrice),
          stop: num(form.stopLoss),
          target: num(form.takeProfit),
          quantity: num(form.quantity) ?? 0,
          accountCurrency,
          balanceAtEntry: num(form.balanceAtEntry),
          leverage: num(form.leverage),
          fees: form.pnlSource === "manual_net" ? (enteredFees ?? 0) : enteredFees,
          entryLiquidity: form.entryLiquidity,
          exitLiquidity: form.exitLiquidity,
          funding: num(form.funding),
          otherCosts: num(form.otherCosts),
          settlementToAccountRate: num(form.settlementToAccountRate),
          manualGross:
            form.pnlSource === "manual"
              ? num(form.manualGross)
              : form.pnlSource === "manual_net" && num(form.manualGross) !== null
                ? grossFromNet(num(form.manualGross) as number, { commission: enteredFees ?? 0, financing: num(form.funding), otherCosts: num(form.otherCosts) })
                : null,
          manualRisk: form.riskBasis === "manual" ? num(form.manualRisk) : null,
        },
        spec,
      ),
    };
  })();

  const result = assetClass === "forex" ? (calc as ReturnType<typeof calculateForex>) : calc && "result" in calc ? calc.result : null;
  const estimatedFeeRate =
    assetClass === "crypto" && selectedInstrument && !form.fees && !form.makerFees && !form.takerFees
      ? (() => {
          const entry = num(form.entryPrice);
          const qty = num(form.quantity);
          if (!entry || !qty) return null;
          const rate = form.entryLiquidity === "maker" ? selectedInstrument.makerFeeRate : selectedInstrument.takerFeeRate;
          return typeof rate === "number" ? feeFromRate({ ...(calc as { spec: CryptoSpec }).spec }, entry, qty, rate) : null;
        })()
      : null;

  /* -------------------------------- Submit -------------------------------- */
  function submit(status: TradeFormInitial["status"], publishAfter: boolean) {
    setError(null);
    const openedAtIso = toIsoOrNull(form.openedAt);
    if (!openedAtIso) {
      setError({ message: "Enter the open date and time.", field: "openedAt" });
      return;
    }
    const base = {
      accountId: form.accountId,
      phaseId: form.phaseId || null,
      direction: form.direction,
      status,
      tradeDate: form.tradeDate || null,
      openedAt: openedAtIso,
      closedAt: toIsoOrNull(form.closedAt),
      entryPrice: num(form.entryPrice) ?? 0,
      exitPrice: num(form.exitPrice) ?? null,
      stopLoss: num(form.stopLoss) ?? null,
      takeProfit: num(form.takeProfit) ?? null,
      quantity: num(form.quantity) ?? 0,
      riskBasis: form.riskBasis,
      manualRisk: num(form.manualRisk) ?? null,
      balanceAtEntry: num(form.balanceAtEntry) ?? null,
      commission: num(form.commission) ?? 0,
      otherCosts: num(form.otherCosts) ?? 0,
      pnlSource: form.pnlSource,
      manualGross: num(form.manualGross) ?? null,
      timeframe: form.timeframe,
      marketBias: form.marketBias,
      entryModel: form.entryModel,
      strategyIds: form.strategyIds,
      planFollowed: form.planFollowed || null,
      followedRules: form.followedRules,
      emotionBefore: form.emotionBefore,
      emotionDuring: form.emotionDuring,
      emotionAfter: form.emotionAfter,
      executionRating: num(form.executionRating) ?? null,
      disciplineRating: num(form.disciplineRating) ?? null,
      mistakeTagIds: form.mistakeTagIds,
      entryReason: form.entryReason,
      exitReason: form.exitReason,
      notes: form.notes,
      lesson: form.lesson,
      privateNotes: form.privateNotes,
      mae: num(form.mae) ?? null,
      mfe: num(form.mfe) ?? null,
      media: form.media,
      fills: form.fills
        .filter((f) => f.price && f.quantity && f.executedAt)
        .map((f) => ({ side: f.side, executedAt: toIsoOrNull(f.executedAt) ?? new Date().toISOString(), price: num(f.price) ?? 0, quantity: num(f.quantity) ?? 0, fee: num(f.fee) ?? 0, note: f.note })),
    };

    startSaving(async () => {
      const payload =
        assetClass === "forex"
          ? { ...base, session: form.session === "auto" ? null : form.session, swap: num(form.swap) ?? 0, quoteToAccountRate: num(form.quoteToAccountRate) ?? null }
          : {
              ...base,
              instrumentId: form.instrumentId,
              contractSize: num(form.contractSize) ?? null,
              leverage: num(form.leverage) ?? null,
              liquidationPrice: num(form.liquidationPrice) ?? null,
              fees: num(form.fees) ?? null,
              makerFees: num(form.makerFees) ?? null,
              takerFees: num(form.takerFees) ?? null,
              entryLiquidity: form.entryLiquidity,
              exitLiquidity: form.exitLiquidity,
              funding: num(form.funding) ?? 0,
              settlementToAccountRate: num(form.settlementToAccountRate) ?? null,
            };

      const res = isEdit
        ? assetClass === "forex"
          ? await updateForexTradeAction(initial.id!, payload as never)
          : await updateCryptoTradeAction(initial.id!, payload as never)
        : assetClass === "forex"
          ? await createForexTradeAction(payload as never)
          : await createCryptoTradeAction(payload as never);

      if (!res.ok) {
        setError({ message: res.error, field: res.field });
        toast.show(res.error, "error");
        return;
      }
      if (publishAfter) {
        const pubRes = await publishTradeAction(res.data.id);
        if (pubRes.ok) setPublication("published");
      }
      toast.show(isEdit ? "Trade saved" : "Trade created", "success");
      router.push(`/${assetClass}/trades/${res.data.id}`);
      router.refresh();
    });
  }

  /** Runs a lifecycle action (unpublish/archive/restore) and updates the local publication badge on success. */
  function lifecycle(action: () => Promise<{ ok: boolean; error?: string }>, nextPublication: "draft" | "published" | "archived") {
    startLifecycle(async () => {
      const res = await action();
      if (!res.ok) {
        toast.show(res.error ?? "Something went wrong.", "error");
        return;
      }
      setPublication(nextPublication);
      toast.show("Saved", "success");
      router.refresh();
    });
  }

  /** Adds a linear perpetual for a typed pair (ETHUSD, SOL/USDT…) and selects it. */
  async function quickAddInstrument() {
    const pair = guessCryptoPair(newSymbol, accountCurrency);
    if (!pair) {
      toast.show("Type a pair like ETHUSD or SOL/USDT.", "error");
      return;
    }
    const existing = options.instruments.find((i) => i.symbol === pair.symbol);
    if (existing) {
      set("instrumentId", existing.id);
      setNewSymbol("");
      return;
    }
    setAddingSymbol(true);
    const res = await createCryptoInstrumentAction({
      symbol: pair.symbol,
      displayName: `${pair.baseAsset} perpetual`,
      baseAsset: pair.baseAsset,
      quoteCurrency: pair.quoteCurrency,
      marketType: "perpetual",
      contractType: "linear",
      settlementCurrency: pair.quoteCurrency,
      contractSize: 1,
      quantityUnit: "coins",
      pricePrecision: 6,
      quantityPrecision: 4,
    });
    setAddingSymbol(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    options.instruments.push(res.data);
    options.instruments.sort((a, b) => a.symbol.localeCompare(b.symbol));
    set("instrumentId", res.data.id);
    setNewSymbol("");
    toast.show(`Added ${pair.symbol}`, "success");
  }

  async function quickAddMistake() {
    if (!newTag.trim()) return;
    const res = await createMistakeTagAction({ name: newTag.trim(), description: "", active: true });
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    options.mistakeTags.push({ id: res.data.id, name: newTag.trim() });
    set("mistakeTagIds", [...form.mistakeTagIds, res.data.id]);
    setNewTag("");
  }

  return (
    <div className="space-y-6">
      {error ? <Notice tone="error">{error.message}</Notice> : null}
      {assetClass === "forex" && !forexInstrument ? (
        <Notice tone="warning">
          The EURUSD instrument is missing or inactive.{" "}
          <a className="underline" href="/instruments">
            Set it up on the Instruments page
          </a>{" "}
          before saving.
        </Notice>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Panel title="Identification">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Account">
                <Select value={form.accountId} onChange={(e) => set("accountId", e.target.value)}>
                  <option value="">Choose an account…</option>
                  {options.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nickname} ({a.currency}){a.firmName ? ` — ${a.firmName}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Phase">
                <Select value={form.phaseId} onChange={(e) => set("phaseId", e.target.value)} disabled={!account}>
                  <option value="">No phase</option>
                  {account?.phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.status === "active" ? "(active)" : `(${p.status})`}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Direction">
                <Select value={form.direction} onChange={(e) => set("direction", e.target.value as "long" | "short")}>
                  <option value="long">Long</option>
                  <option value="short">Short</option>
                </Select>
              </Field>
              <Field label="Status">
                <Select value={form.status} onChange={(e) => set("status", e.target.value as TradeFormInitial["status"])}>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                  <option value="cancelled">Cancelled</option>
                </Select>
              </Field>
              <Field label="Trade date" hint="Leave blank to use the open time, in the journal's time zone.">
                <Input type="date" value={form.tradeDate} onChange={(e) => set("tradeDate", e.target.value)} />
              </Field>
              <Field label="Opened at" error={error?.field === "openedAt" ? error.message : null}>
                <Input type="datetime-local" value={form.openedAt} onChange={(e) => set("openedAt", e.target.value)} />
              </Field>
              {form.status !== "open" ? (
                <Field label="Closed at" error={error?.field === "closedAt" ? error.message : null}>
                  <Input type="datetime-local" value={form.closedAt} onChange={(e) => set("closedAt", e.target.value)} />
                </Field>
              ) : null}
            </div>
          </Panel>

          {assetClass === "crypto" ? (
            <Panel title="Instrument">
              <Field label="Instrument">
                <Select value={form.instrumentId} onChange={(e) => set("instrumentId", e.target.value)}>
                  <option value="">Choose an instrument…</option>
                  {options.instruments.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.symbol} — {i.marketType} / {i.contractType}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Field label="Not in the list? Add a pair">
                  <Input
                    value={newSymbol}
                    onChange={(e) => setNewSymbol(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void quickAddInstrument();
                      }
                    }}
                    placeholder="ETHUSD, SOL/USDT…"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-56 font-mono uppercase"
                  />
                </Field>
                <Button variant="secondary" onClick={() => void quickAddInstrument()} disabled={addingSymbol || !newSymbol.trim()}>
                  {addingSymbol ? "Adding…" : "Add"}
                </Button>
              </div>
              <p className="meta mt-1 normal-case">Added as a linear perpetual, 1 coin per contract. Fees and other details can be changed under Instruments.</p>
              {selectedInstrument ? (
                <p className="meta mt-2">
                  Contract size {selectedInstrument.contractSize} · settles in {selectedInstrument.settlementCurrency} · maker{" "}
                  {selectedInstrument.makerFeeRate != null ? `${(selectedInstrument.makerFeeRate * 100).toFixed(3)}%` : "—"} / taker{" "}
                  {selectedInstrument.takerFeeRate != null ? `${(selectedInstrument.takerFeeRate * 100).toFixed(3)}%` : "—"}
                </p>
              ) : null}
            </Panel>
          ) : null}

          <Panel title="Execution">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Entry price">
                <Input inputMode="decimal" value={form.entryPrice} onChange={(e) => set("entryPrice", e.target.value)} />
              </Field>
              {form.status !== "open" ? (
                <Field label="Exit price" error={error?.field === "exitPrice" ? error.message : null}>
                  <Input inputMode="decimal" value={form.exitPrice} onChange={(e) => set("exitPrice", e.target.value)} />
                </Field>
              ) : null}
              <Field label="Stop loss" error={result?.issues.find((i) => i.field === "stopLoss")?.message}>
                <Input inputMode="decimal" value={form.stopLoss} onChange={(e) => set("stopLoss", e.target.value)} />
              </Field>
              <Field label="Take profit">
                <Input inputMode="decimal" value={form.takeProfit} onChange={(e) => set("takeProfit", e.target.value)} />
              </Field>
              <Field label={assetClass === "forex" ? "Lot size" : `Quantity (${selectedInstrument?.quantityUnit ?? "units"})`}>
                <Input inputMode="decimal" value={form.quantity} onChange={(e) => set("quantity", e.target.value)} />
                {assetClass === "forex" ? (
                  <div className="mt-1.5 flex gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => set("quantity", "1")}>Standard (1.0)</Button>
                    <Button size="sm" variant="ghost" onClick={() => set("quantity", "0.1")}>Mini (0.1)</Button>
                    <Button size="sm" variant="ghost" onClick={() => set("quantity", "0.01")}>Micro (0.01)</Button>
                  </div>
                ) : null}
              </Field>
              {assetClass === "crypto" ? (
                <Field label="Contract size override" hint={`Instrument default: ${selectedInstrument?.contractSize ?? "—"}`}>
                  <Input inputMode="decimal" value={form.contractSize} onChange={(e) => set("contractSize", e.target.value)} />
                </Field>
              ) : null}
            </div>

            <FillsEditor fills={form.fills} onChange={(fills) => set("fills", fills)} />
          </Panel>

          <Panel title="Risk">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Risk basis">
                <Select value={form.riskBasis} onChange={(e) => set("riskBasis", e.target.value as "stop_loss" | "manual")}>
                  <option value="stop_loss">From the stop loss</option>
                  <option value="manual">Manual</option>
                </Select>
              </Field>
              {form.riskBasis === "manual" ? (
                <Field label={`Initial risk (${accountCurrency})`}>
                  <Input inputMode="decimal" value={form.manualRisk} onChange={(e) => set("manualRisk", e.target.value)} />
                </Field>
              ) : (
                <Field label="Initial risk" hint="Calculated from the stop below.">
                  <Input disabled value={result?.initialRisk != null ? `${result.initialRisk} ${accountCurrency}` : "—"} />
                </Field>
              )}
              <Field label="Balance at entry">
                <Input inputMode="decimal" value={form.balanceAtEntry} onChange={(e) => set("balanceAtEntry", e.target.value)} placeholder={account?.recordedBalance != null ? String(account.recordedBalance) : undefined} />
              </Field>
              <Field label="Risk %" hint="Calculated.">
                <Input disabled value={result?.riskPct != null ? `${result.riskPct}%` : "—"} />
              </Field>
            </div>
          </Panel>

          {assetClass === "crypto" ? (
            <Panel title="Leverage, margin & liquidation">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Leverage (×)">
                  <Input inputMode="decimal" value={form.leverage} onChange={(e) => set("leverage", e.target.value)} />
                </Field>
                <Field label="Margin used" hint="Calculated for reference — leverage never changes the position size or P&L.">
                  <Input disabled value={calc && "result" in calc && calc.result.marginUsed != null ? `${calc.result.marginUsed} ${accountCurrency}` : "—"} />
                </Field>
                <Field label="Liquidation price" hint="Entered from your platform; never estimated.">
                  <Input inputMode="decimal" value={form.liquidationPrice} onChange={(e) => set("liquidationPrice", e.target.value)} />
                </Field>
              </div>
            </Panel>
          ) : null}

          <Panel title="Results">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="P&L source">
                <Select value={form.pnlSource} onChange={(e) => set("pnlSource", e.target.value as "calculated" | "manual" | "manual_net")}>
                  <option value="calculated">Calculated</option>
                  <option value="manual_net">Broker&apos;s final P&amp;L (after costs)</option>
                  <option value="manual">Broker&apos;s gross P&amp;L (before costs)</option>
                </Select>
              </Field>
              {form.pnlSource === "manual_net" ? (
                <Field label={`Final P&L (${accountCurrency})`} hint="As your broker shows it. Commission, swap and costs below are optional.">
                  <Input inputMode="decimal" value={form.manualGross} onChange={(e) => set("manualGross", e.target.value)} />
                </Field>
              ) : form.pnlSource === "manual" ? (
                <Field label={`Gross P&L (${accountCurrency})`}>
                  <Input inputMode="decimal" value={form.manualGross} onChange={(e) => set("manualGross", e.target.value)} />
                </Field>
              ) : (
                <Field label="Gross P&L" hint="Calculated.">
                  <Input disabled value={result?.gross != null ? `${result.gross} ${accountCurrency}` : "—"} />
                </Field>
              )}
              {assetClass === "forex" ? (
                <>
                  <Field label="Commission" hint={forexInstrument?.commissionPerLot ? `Instrument rate: ${forexInstrument.commissionPerLot} per lot` : undefined}>
                    <Input inputMode="decimal" value={form.commission} onChange={(e) => set("commission", e.target.value)} />
                  </Field>
                  <Field label="Swap">
                    <Input inputMode="decimal" value={form.swap} onChange={(e) => set("swap", e.target.value)} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Fees (total, overrides the estimate)">
                    <Input inputMode="decimal" value={form.fees} onChange={(e) => set("fees", e.target.value)} />
                  </Field>
                  <Field label="Funding (signed, perpetuals)">
                    <Input inputMode="decimal" value={form.funding} onChange={(e) => set("funding", e.target.value)} />
                  </Field>
                  <Field label="Maker fees (breakdown)">
                    <Input inputMode="decimal" value={form.makerFees} onChange={(e) => set("makerFees", e.target.value)} />
                  </Field>
                  <Field label="Taker fees (breakdown)">
                    <Input inputMode="decimal" value={form.takerFees} onChange={(e) => set("takerFees", e.target.value)} />
                  </Field>
                  <Field label="Entry fill">
                    <Select value={form.entryLiquidity} onChange={(e) => set("entryLiquidity", e.target.value as "maker" | "taker")}>
                      <option value="taker">Taker</option>
                      <option value="maker">Maker</option>
                    </Select>
                  </Field>
                  <Field label="Exit fill">
                    <Select value={form.exitLiquidity} onChange={(e) => set("exitLiquidity", e.target.value as "maker" | "taker")}>
                      <option value="taker">Taker</option>
                      <option value="maker">Maker</option>
                    </Select>
                  </Field>
                  {estimatedFeeRate != null ? <p className="meta sm:col-span-2">Rate estimate so far: ~{round(estimatedFeeRate, 6)} {selectedInstrument?.settlementCurrency}</p> : null}
                </>
              )}
              <Field label="Other costs">
                <Input inputMode="decimal" value={form.otherCosts} onChange={(e) => set("otherCosts", e.target.value)} />
              </Field>
              <Field label="Net P&L" hint="Calculated.">
                <Input disabled value={result?.net != null ? `${result.net} ${accountCurrency}` : "—"} />
              </Field>
              {assetClass === "forex" ? (
                <>
                  <Field label="Pips" hint="Calculated.">
                    <Input disabled value={result && "pips" in result && result.pips != null ? String(result.pips) : "—"} />
                  </Field>
                  <Field label="Pip value" hint="Calculated.">
                    <Input disabled value={result && "pipValue" in result && result.pipValue != null ? `${result.pipValue} ${accountCurrency}` : "—"} />
                  </Field>
                </>
              ) : null}
              <Field label="Planned R:R" hint="Calculated.">
                <Input disabled value={result?.plannedRR != null ? `${result.plannedRR}R` : "—"} />
              </Field>
              <Field label="Realized R" hint="Calculated.">
                <Input disabled value={result?.realizedR != null ? `${result.realizedR}R` : "—"} />
              </Field>
              {needsForexRate ? (
                <Field label={`EUR/USD → ${accountCurrency} rate`} error={result?.issues.find((i) => i.field === "quoteToAccountRate")?.message}>
                  <Input inputMode="decimal" value={form.quoteToAccountRate} onChange={(e) => set("quoteToAccountRate", e.target.value)} />
                </Field>
              ) : null}
              {assetClass === "crypto" && selectedInstrument && selectedInstrument.settlementCurrency.toUpperCase() !== accountCurrency.toUpperCase() ? (
                <Field label={`${selectedInstrument.settlementCurrency} → ${accountCurrency} rate`} error={result?.issues.find((i) => i.field === "settlementToAccountRate")?.message}>
                  <Input inputMode="decimal" value={form.settlementToAccountRate} onChange={(e) => set("settlementToAccountRate", e.target.value)} />
                </Field>
              ) : null}
            </div>
            {result?.issues.length ? (
              <ul className="mt-3 space-y-1">
                {result.issues.map((i) => (
                  <li key={i.field} className="text-[0.8125rem] text-danger">
                    {i.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>

          <Panel title="Setup">
            <div className="grid gap-4 sm:grid-cols-2">
              {assetClass === "forex" ? (
                <Field label="Session" hint="Auto-detected from the open time unless overridden.">
                  <Select value={form.session} onChange={(e) => set("session", e.target.value as TradeFormInitial["session"])}>
                    <option value="auto">Auto</option>
                    {FOREX_SESSIONS.map((s) => (
                      <option key={s} value={s}>
                        {SESSION_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <Field label="Timeframe">
                <Select value={form.timeframe} onChange={(e) => set("timeframe", e.target.value)}>
                  <option value="">—</option>
                  {TIMEFRAMES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Market bias">
                <Input value={form.marketBias} onChange={(e) => set("marketBias", e.target.value)} />
              </Field>
              <Field label="Entry model">
                <Input value={form.entryModel} onChange={(e) => set("entryModel", e.target.value)} />
              </Field>
              <Field label="Plan followed">
                <Select value={form.planFollowed} onChange={(e) => set("planFollowed", e.target.value as TradeFormInitial["planFollowed"])}>
                  <option value="">—</option>
                  {PLAN_FOLLOWED.map((p) => (
                    <option key={p} value={p}>
                      {p[0].toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-center">
                <Checkbox
                  label="Followed the rules"
                  checked={form.followedRules === true}
                  onChange={(e) => set("followedRules", e.target.checked)}
                />
              </div>
            </div>
            <div className="mt-4 space-y-2">
              <p className="label">Strategies &amp; setups</p>
              <div className="flex flex-wrap gap-2">
                {options.strategies.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5 border border-rule-soft px-2.5 py-1.5 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-ink"
                      checked={form.strategyIds.includes(s.id)}
                      onChange={(e) => set("strategyIds", e.target.checked ? [...form.strategyIds, s.id] : form.strategyIds.filter((id) => id !== s.id))}
                    />
                    {s.name} <span className="meta normal-case">{s.kind}</span>
                  </label>
                ))}
                {!options.strategies.length ? <p className="text-sm text-muted">No strategies yet.</p> : null}
              </div>
            </div>
          </Panel>

          <Panel title="Psychology">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Emotion before">
                <Input value={form.emotionBefore} onChange={(e) => set("emotionBefore", e.target.value)} />
              </Field>
              <Field label="Emotion during">
                <Input value={form.emotionDuring} onChange={(e) => set("emotionDuring", e.target.value)} />
              </Field>
              <Field label="Emotion after">
                <Input value={form.emotionAfter} onChange={(e) => set("emotionAfter", e.target.value)} />
              </Field>
              <Field label="Execution rating (1–5)">
                <Select value={form.executionRating} onChange={(e) => set("executionRating", e.target.value)}>
                  <option value="">—</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Discipline rating (1–5)">
                <Select value={form.disciplineRating} onChange={(e) => set("disciplineRating", e.target.value)}>
                  <option value="">—</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="mt-4 space-y-2">
              <p className="label">Mistake tags</p>
              <div className="flex flex-wrap gap-2">
                {options.mistakeTags.map((t) => (
                  <label key={t.id} className="flex items-center gap-1.5 border border-rule-soft px-2.5 py-1.5 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-ink"
                      checked={form.mistakeTagIds.includes(t.id)}
                      onChange={(e) => set("mistakeTagIds", e.target.checked ? [...form.mistakeTagIds, t.id] : form.mistakeTagIds.filter((id) => id !== t.id))}
                    />
                    {t.name}
                  </label>
                ))}
              </div>
              <div className="flex max-w-xs gap-2">
                <Input placeholder="Quick-add a mistake tag" value={newTag} onChange={(e) => setNewTag(e.target.value)} />
                <Button variant="secondary" size="sm" onClick={quickAddMistake}>
                  Add
                </Button>
              </div>
            </div>
          </Panel>

          <Panel title="Notes">
            <div className="space-y-4">
              <Field label="Entry reason">
                <Textarea value={form.entryReason} onChange={(e) => set("entryReason", e.target.value)} />
              </Field>
              <Field label="Exit reason">
                <Textarea value={form.exitReason} onChange={(e) => set("exitReason", e.target.value)} />
              </Field>
              <Field label="Notes" hint="Shown on the public trade page when published.">
                <Textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
              <Field label="Lesson">
                <Textarea value={form.lesson} onChange={(e) => set("lesson", e.target.value)} />
              </Field>
              <Field label="Private notes" hint="Never shown publicly.">
                <Textarea value={form.privateNotes} onChange={(e) => set("privateNotes", e.target.value)} />
              </Field>
            </div>
          </Panel>

          <Panel title="How far the trade moved (optional)" description="MAE and MFE in trader terms. Copy them from your platform if it shows them; leave blank if not. They are never guessed from entry and exit.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Worst point against you (MAE)" hint="The biggest open loss before you closed, in money. E.g. 150 if it was down $150 at worst.">
                <Input inputMode="decimal" value={form.mae} onChange={(e) => set("mae", e.target.value)} />
              </Field>
              <Field label="Best point in your favour (MFE)" hint="The biggest open profit before you closed, in money. E.g. 400 if it was up $400 at best.">
                <Input inputMode="decimal" value={form.mfe} onChange={(e) => set("mfe", e.target.value)} />
              </Field>
            </div>
          </Panel>

          <Panel title="Screenshots" actions={<Button size="sm" variant="secondary" onClick={() => setPickerOpen(true)}>Add from library</Button>}>
            {form.media.length ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {form.media.map((m, i) => {
                  const item = mediaMap[m.mediaId];
                  return (
                    <li key={`${m.mediaId}-${i}`} className="space-y-1.5">
                      {item ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.url} alt={item.alt} className="aspect-[4/3] w-full bg-paper-2 object-cover" />
                      ) : (
                        <div className="aspect-[4/3] w-full bg-paper-2" />
                      )}
                      <Select value={m.kind} onChange={(e) => set("media", form.media.map((x, j) => (j === i ? { ...x, kind: e.target.value as TradeMediaKind } : x)))}>
                        {MEDIA_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {MEDIA_KIND_LABELS[k]}
                          </option>
                        ))}
                      </Select>
                      <Input placeholder="Caption" value={m.caption} onChange={(e) => set("media", form.media.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
                      <div className="flex justify-between gap-1">
                        <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => set("media", moveItem(form.media, i, i - 1))}>
                          ↑
                        </Button>
                        <Button size="sm" variant="ghost" disabled={i === form.media.length - 1} onClick={() => set("media", moveItem(form.media, i, i + 1))}>
                          ↓
                        </Button>
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => set("media", form.media.filter((_, j) => j !== i))}>
                          Remove
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">No screenshots yet.</p>
            )}
          </Panel>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <Panel title="Save" actions={isEdit ? <Badge tone={publication === "published" ? "published" : publication === "archived" ? "archived" : "draft"}>{publication}</Badge> : null}>
            <div className="flex flex-col gap-2">
              <Button variant="secondary" loading={saving} onClick={() => submit(form.status, false)}>
                Save draft
              </Button>
              <Button variant="primary" loading={saving} onClick={() => submit(form.status, true)}>
                {isEdit ? "Update & publish" : "Save & publish"}
              </Button>
            </div>
          </Panel>

          {isEdit ? (
            <Panel title="Actions">
              <div className="flex flex-col gap-2">
                {publication === "published" ? (
                  <Button variant="secondary" loading={lifecyclePending} onClick={() => lifecycle(() => unpublishTradeAction(initial.id!), "draft")}>
                    Unpublish
                  </Button>
                ) : null}
                {publication === "archived" ? (
                  <Button variant="secondary" loading={lifecyclePending} onClick={() => lifecycle(() => restoreTradeAction(initial.id!), "draft")}>
                    Restore
                  </Button>
                ) : (
                  <Button variant="secondary" loading={lifecyclePending} onClick={() => lifecycle(() => archiveTradeAction(initial.id!), "archived")}>
                    Archive
                  </Button>
                )}
                <Button
                  variant="secondary"
                  loading={lifecyclePending}
                  onClick={() =>
                    startLifecycle(async () => {
                      const res = await duplicateTradeAction(initial.id!);
                      if (!res.ok) {
                        toast.show(res.error, "error");
                        return;
                      }
                      toast.show("Duplicated as a new draft", "success");
                      router.push(`/${assetClass}/trades/${res.data.id}`);
                    })
                  }
                >
                  Duplicate
                </Button>
                <Button variant="danger" loading={lifecyclePending} onClick={() => setConfirmDelete(true)}>
                  Delete
                </Button>
              </div>
            </Panel>
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          startLifecycle(async () => {
            const res = await deleteTradeAction(initial.id!);
            setConfirmDelete(false);
            if (!res.ok) {
              toast.show(res.error, "error");
              return;
            }
            toast.show("Deleted", "success");
            router.push(`/${assetClass}/trades`);
          })
        }
        title="Delete this trade?"
        description="This cannot be undone."
        confirmLabel="Delete trade"
        loading={lifecyclePending}
      />

      <MediaPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        multiple
        onSelect={(items) => {
          setMediaMap((m) => ({ ...m, ...Object.fromEntries(items.map((i) => [i.id, i])) }));
          set("media", [...form.media, ...items.map((i, idx) => ({ mediaId: i.id, kind: "other" as TradeMediaKind, caption: "", position: form.media.length + idx }))]);
        }}
      />
    </div>
  );
}

function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next.map((x, i) => (typeof x === "object" && x !== null && "position" in (x as object) ? { ...(x as object), position: i } : x)) as T[];
}

function FillsEditor({ fills, onChange }: { fills: FillRow[]; onChange: (fills: FillRow[]) => void }) {
  function update(i: number, patch: Partial<FillRow>) {
    onChange(fills.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  }
  return (
    <div className="mt-5 space-y-2">
      <div className="flex items-center justify-between">
        <p className="label">Partial entries / exits (optional)</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onChange([...fills, { side: "entry", executedAt: "", price: "", quantity: "", fee: "0", note: "" }])}
        >
          + Add fill
        </Button>
      </div>
      {fills.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-rule-soft text-left">
                <th className="label py-1.5">Side</th>
                <th className="label py-1.5">Time</th>
                <th className="label py-1.5">Price</th>
                <th className="label py-1.5">Quantity</th>
                <th className="label py-1.5">Fee</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {fills.map((f, i) => (
                <tr key={i} className="border-b border-rule-soft">
                  <td className="py-1.5 pr-2">
                    <Select value={f.side} onChange={(e) => update(i, { side: e.target.value as "entry" | "exit" })}>
                      <option value="entry">Entry</option>
                      <option value="exit">Exit</option>
                    </Select>
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input type="datetime-local" value={f.executedAt} onChange={(e) => update(i, { executedAt: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input inputMode="decimal" value={f.price} onChange={(e) => update(i, { price: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input inputMode="decimal" value={f.quantity} onChange={(e) => update(i, { quantity: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input inputMode="decimal" value={f.fee} onChange={(e) => update(i, { fee: e.target.value })} />
                  </td>
                  <td className="py-1.5">
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => onChange(fills.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted">When fills are given, the entry/exit price and quantity are averaged from them.</p>
      )}
    </div>
  );
}
