"use client";

/**
 * Shared trade form for Forex (any configured pair) and crypto trades.
 * Sections: Execution · Strategy & analysis · Psychology & execution ·
 * Screenshots · Notes, each collapsible. The live preview runs the same pure
 * calc/* functions the server uses; the server still recomputes and stores
 * the authoritative numbers (client figures are never trusted).
 * Ctrl/⌘+Enter saves from anywhere in the form.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { createCryptoTradeAction, createForexTradeAction, deleteTradeAction, duplicateTradeAction, updateCryptoTradeAction, updateForexTradeAction } from "@/lib/journal/actions/trades";
import { createMistakeTagAction } from "@/lib/journal/actions/tags";
import { createCryptoInstrumentAction } from "@/lib/journal/actions/instruments";
import { calculateCrypto, feeFromRate, guessCryptoPair, resolveCryptoFees, type CryptoSpec } from "@/lib/journal/calc/crypto";
import { blockingIssues, grossFromNet, round, type CalcIssue } from "@/lib/journal/calc/common";
import { resolvePosition } from "@/lib/journal/calc/fills";
import { calculateForex, forexSpecFromInstrument, needsQuoteRate } from "@/lib/journal/calc/forex";
import { FOREX_SESSIONS, PLAN_FOLLOWED, SESSION_LABELS, TIMEFRAMES } from "@/lib/journal/constants";
import type { TradeOptions } from "@/lib/journal/server/trade-options";
import type { MediaItem } from "@/lib/media/service";
import { TradeMediaEditor } from "@/components/app/media/trade-media-editor";
import { useToast } from "@/components/ui/toast";
import { Button, ConfirmDialog, cx, Field, Input, Notice, Select, Textarea } from "@/components/ui/ui";
import { isoToLocalInput, localInputToIso, type FillRow, type TradeFormInitial } from "./trade-form-types";

export type { FillRow, TradeFormInitial, TradeMediaRow } from "./trade-form-types";

const num = (s: string): number | undefined => {
  const n = Number(s.replace(/,/g, "."));
  return s.trim() !== "" && Number.isFinite(n) ? n : undefined;
};

/** True once the component has hydrated (times are shown in the browser's zone only then). */
function useHydrated() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function fmt(value: number | null | undefined, unit = "", places = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })}${unit ? ` ${unit}` : ""}`;
}
function signed(value: number | null | undefined, unit = "", places = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${fmt(value, unit, places)}`;
}

type SectionKey = "execution" | "strategy" | "psychology" | "screenshots" | "notes";
type FieldError = { message: string; field?: string };

const SECTION_OF_FIELD: Record<string, SectionKey> = {
  timeframe: "strategy",
  marketBias: "strategy",
  entryModel: "strategy",
  thesis: "strategy",
  entryReason: "strategy",
  exitReason: "strategy",
  strategyIds: "strategy",
  mistakeTagIds: "psychology",
  executionRating: "psychology",
  disciplineRating: "psychology",
  mae: "psychology",
  mfe: "psychology",
  notes: "notes",
  lesson: "notes",
  privateNotes: "notes",
  media: "screenshots",
};

export function TradeForm({
  assetClass,
  initial,
  options,
  initialMedia,
  compact = false,
  cancelHref,
}: {
  assetClass: "forex" | "crypto";
  initial: TradeFormInitial;
  options: TradeOptions;
  initialMedia: MediaItem[];
  /** Quick entry: only Execution starts open; the other sections are one click away. */
  compact?: boolean;
  /** Where "Cancel" goes (the trade's read view when editing). */
  cancelHref?: string;
  /** @deprecated Forex pairs now come from options.instruments. */
  forexInstrument?: unknown;
  /** @deprecated Publication is not a product concept; ignored. */
  initialPublication?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const hydrated = useHydrated();
  const formRef = useRef<HTMLDivElement>(null);
  const isEdit = !!initial.id;

  const [form, setForm] = useState<TradeFormInitial>(() => {
    let next = initial;
    // A new trade starts on the account's active phase and the last-used instrument.
    if (!next.phaseId && next.accountId && !isEdit) {
      const active = options.accounts.find((a) => a.id === next.accountId)?.phases.find((p) => p.status === "active");
      if (active) next = { ...next, phaseId: active.id };
    }
    if (!next.instrumentId && options.defaults.instrumentId) next = { ...next, instrumentId: options.defaults.instrumentId };
    return next;
  });
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    execution: true,
    strategy: !compact,
    psychology: !compact,
    screenshots: !compact || initial.media.length > 0,
    notes: !compact,
  });
  const [mediaMap, setMediaMap] = useState<Record<string, MediaItem>>(() => Object.fromEntries(initialMedia.map((m) => [m.id, m])));
  const [mistakeTags, setMistakeTags] = useState(options.mistakeTags);
  const [instruments, setInstruments] = useState(options.instruments);
  const [newTag, setNewTag] = useState("");
  const [newSymbol, setNewSymbol] = useState("");
  const [addingSymbol, setAddingSymbol] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saving, startSaving] = useTransition();
  const [busy, startBusy] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [serverError, setServerError] = useState<string | null>(null);

  function set<K extends keyof TradeFormInitial>(key: K, value: TradeFormInitial[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
    setErrors((es) => es.filter((e) => e.field !== key));
  }

  const errorFor = (field: string) => errors.find((e) => e.field === field)?.message ?? null;

  const account = options.accounts.find((a) => a.id === form.accountId);
  const instrument = instruments.find((i) => i.id === form.instrumentId) ?? null;
  const accountCurrency = account?.currency ?? "USD";
  const forexSpec = assetClass === "forex" && instrument ? forexSpecFromInstrument(instrument) : null;
  const needsForexRate = !!forexSpec && needsQuoteRate(forexSpec, accountCurrency);

  /* ------------------------------ Live calc ------------------------------ */
  // Same rules as the server (server/trades.ts): fills set the averages and the size,
  // a closed trade's exit fills must match its entry fills, fill fees come on top.
  const position = resolvePosition({
    status: form.status,
    entry: num(form.entryPrice) ?? 0,
    exit: form.status === "open" ? null : (num(form.exitPrice) ?? null),
    quantity: num(form.quantity) ?? 0,
    fills: form.fills
      .filter((f) => f.price && f.quantity && f.executedAt)
      .map((f) => ({ side: f.side, price: num(f.price) ?? 0, quantity: num(f.quantity) ?? 0, fee: num(f.fee) ?? 0 })),
    contractType: (instrument?.contractType ?? "linear") as "linear" | "inverse",
    quantityPrecision: instrument?.quantityPrecision,
  });
  const forexCommission = round((num(form.commission) ?? 0) + position.fillFees, 8);

  const manualGrossFor = (fees: number | undefined, financing: number | undefined) =>
    form.pnlSource === "manual"
      ? num(form.manualGross)
      : form.pnlSource === "manual_net" && num(form.manualGross) !== undefined
        ? grossFromNet(num(form.manualGross) as number, { commission: fees ?? 0, financing, otherCosts: num(form.otherCosts) })
        : null;

  const forexResult =
    assetClass === "forex" && forexSpec
      ? calculateForex(
          {
            direction: form.direction,
            entry: position.entry,
            exit: position.exit,
            stop: num(form.stopLoss),
            target: num(form.takeProfit),
            lots: position.quantity,
            accountCurrency,
            balanceAtEntry: num(form.balanceAtEntry),
            commission: forexCommission,
            swap: num(form.swap),
            otherCosts: num(form.otherCosts),
            quoteToAccountRate: needsForexRate ? num(form.quoteToAccountRate) : null,
            manualGross: manualGrossFor(forexCommission, num(form.swap)),
            manualRisk: form.riskBasis === "manual" ? num(form.manualRisk) : null,
          },
          forexSpec,
        )
      : null;

  const cryptoSpec: CryptoSpec | null =
    assetClass === "crypto" && instrument
      ? {
          marketType: instrument.marketType as CryptoSpec["marketType"],
          contractType: instrument.contractType as CryptoSpec["contractType"],
          baseAsset: instrument.baseAsset,
          quoteCurrency: instrument.quoteCurrency,
          settlementCurrency: instrument.settlementCurrency,
          contractSize: num(form.contractSize) ?? instrument.contractSize,
          makerFeeRate: instrument.makerFeeRate,
          takerFeeRate: instrument.takerFeeRate,
        }
      : null;
  const cryptoFees = cryptoSpec
    ? resolveCryptoFees(
        cryptoSpec,
        {
          fees: num(form.fees),
          makerFees: num(form.makerFees),
          takerFees: num(form.takerFees),
          entryLiquidity: form.entryLiquidity,
          exitLiquidity: form.exitLiquidity,
          settlementToAccountRate: num(form.settlementToAccountRate),
          fillFees: position.fillFees,
        },
        accountCurrency,
        position.entry,
        position.exit,
        position.quantity,
      )
    : null;
  const enteredFees = cryptoFees?.total;
  const cryptoResult = cryptoSpec
    ? calculateCrypto(
        {
          direction: form.direction,
          entry: position.entry,
          exit: position.exit,
          stop: num(form.stopLoss),
          target: num(form.takeProfit),
          quantity: position.quantity,
          accountCurrency,
          balanceAtEntry: num(form.balanceAtEntry),
          leverage: num(form.leverage),
          fees: enteredFees,
          entryLiquidity: form.entryLiquidity,
          exitLiquidity: form.exitLiquidity,
          funding: num(form.funding),
          otherCosts: num(form.otherCosts),
          settlementToAccountRate: num(form.settlementToAccountRate),
          manualGross: manualGrossFor(enteredFees, num(form.funding)),
          manualRisk: form.riskBasis === "manual" ? num(form.manualRisk) : null,
        },
        cryptoSpec,
      )
    : null;
  const result = forexResult ?? cryptoResult;
  /** Everything the preview found, fills and fees included; blocking ones stop the save (as on the server). */
  const allIssues: CalcIssue[] = [...position.issues, ...(cryptoFees?.issues ?? []), ...(result?.issues ?? [])];
  const blocking = blockingIssues(allIssues, form.status);
  const blockingFor = (field: string) => blocking.find((i) => i.field === field)?.message;
  const estimatedEntryFee =
    cryptoSpec && instrument && !form.fees && !form.makerFees && !form.takerFees && num(form.entryPrice) && num(form.quantity)
      ? (() => {
          const rate = form.entryLiquidity === "maker" ? instrument.makerFeeRate : instrument.takerFeeRate;
          return typeof rate === "number" ? feeFromRate(cryptoSpec, num(form.entryPrice) as number, num(form.quantity) as number, rate) : null;
        })()
      : null;
  const suggestedCommission =
    assetClass === "forex" && instrument?.commissionPerLot && num(form.quantity) ? round(instrument.commissionPerLot * (num(form.quantity) as number), 2) : null;

  /* ------------------------------ Validation ------------------------------ */
  function validate(): FieldError[] {
    const out: FieldError[] = [];
    if (!form.accountId) out.push({ field: "accountId", message: "Choose an account." });
    if (!form.instrumentId) out.push({ field: "instrumentId", message: assetClass === "forex" ? "Choose the pair you traded." : "Choose an instrument." });
    if (!(num(form.entryPrice)! > 0)) out.push({ field: "entryPrice", message: "Enter the entry price." });
    if (!(num(form.quantity)! > 0)) out.push({ field: "quantity", message: assetClass === "forex" ? "Enter the lot size." : "Enter the quantity." });
    if (!form.openedAt) out.push({ field: "openedAt", message: "Enter when the trade was opened." });
    if (form.status === "closed") {
      if (!form.closedAt) out.push({ field: "closedAt", message: "Enter when the trade was closed." });
      const hasManual = form.pnlSource !== "calculated" && num(form.manualGross) !== undefined;
      if (!(num(form.exitPrice)! > 0) && !hasManual) out.push({ field: "exitPrice", message: "A closed trade needs an exit price, or the broker's P&L." });
    }
    if (form.openedAt && form.closedAt && new Date(form.closedAt) < new Date(form.openedAt)) out.push({ field: "closedAt", message: "The close time can't be before the open time." });
    // Every blocking calculation issue, exactly as the server refuses them (calc/common.ts blockingIssues).
    for (const issue of blocking) if (!out.some((o) => o.field === issue.field)) out.push({ field: issue.field, message: issue.message });
    return out;
  }

  function focusField(field?: string) {
    if (!field) return;
    const section = SECTION_OF_FIELD[field] ?? "execution";
    setOpen((o) => ({ ...o, [section]: true }));
    requestAnimationFrame(() => {
      const el = formRef.current?.querySelector<HTMLElement>(`[data-field="${field}"] input, [data-field="${field}"] select, [data-field="${field}"] textarea`);
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  /* -------------------------------- Submit -------------------------------- */
  function submit() {
    if (saving) return;
    const problems = validate();
    if (problems.length) {
      setErrors(problems);
      toast.show(problems.length === 1 ? problems[0].message : `${problems.length} fields need attention.`, "error");
      focusField(problems[0].field);
      return;
    }
    setErrors([]);
    setServerError(null);
    const base = {
      accountId: form.accountId,
      phaseId: form.phaseId || null,
      direction: form.direction,
      status: form.status,
      tradeDate: form.tradeDate || null,
      openedAt: form.openedAt,
      closedAt: form.status === "open" ? null : form.closedAt || null,
      entryPrice: num(form.entryPrice) ?? 0,
      exitPrice: form.status === "open" ? null : (num(form.exitPrice) ?? null),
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
      timeframe: form.timeframe as never,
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
      thesis: form.thesis,
      entryReason: form.entryReason,
      exitReason: form.exitReason,
      notes: form.notes,
      lesson: form.lesson,
      privateNotes: form.privateNotes,
      mae: num(form.mae) ?? null,
      mfe: num(form.mfe) ?? null,
      media: form.media.map((m, i) => ({ ...m, position: i })),
      fills: form.fills
        .filter((f) => f.price && f.quantity && f.executedAt)
        .map((f) => ({ side: f.side, executedAt: f.executedAt, price: num(f.price) ?? 0, quantity: num(f.quantity) ?? 0, fee: num(f.fee) ?? 0, note: f.note })),
    };

    startSaving(async () => {
      const res =
        assetClass === "forex"
          ? await (isEdit ? (p: never) => updateForexTradeAction(initial.id!, p) : createForexTradeAction)({
              ...base,
              instrumentId: form.instrumentId,
              session: form.session === "auto" ? "auto" : form.session,
              swap: num(form.swap) ?? 0,
              quoteToAccountRate: needsForexRate ? (num(form.quoteToAccountRate) ?? null) : null,
            } as never)
          : await (isEdit ? (p: never) => updateCryptoTradeAction(initial.id!, p) : createCryptoTradeAction)({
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
            } as never);

      if (!res.ok) {
        const field = res.field?.split(".")[0];
        setErrors([{ message: res.error, field }]);
        setServerError(res.error);
        toast.show(res.error, "error");
        focusField(field);
        return;
      }
      setDirty(false);
      toast.show(isEdit ? "Trade saved" : "Trade logged", "success");
      router.push(`/${assetClass}/trades/${res.data.id}`);
      router.refresh();
    });
  }

  // Ctrl/⌘+Enter saves from anywhere in the form.
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => {
    const el = formRef.current;
    if (!el) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submitRef.current();
      }
    }
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  /* ------------------------------ Helpers ------------------------------ */
  function chooseAccount(id: string) {
    const next = options.accounts.find((a) => a.id === id);
    const active = next?.phases.find((p) => p.status === "active");
    setForm((f) => ({ ...f, accountId: id, phaseId: active?.id ?? "" }));
    setDirty(true);
    setErrors((es) => es.filter((e) => e.field !== "accountId"));
  }

  /** Adds a linear perpetual for a typed pair (ETHUSD, SOL/USDT…) and selects it. */
  async function quickAddInstrument() {
    const pair = guessCryptoPair(newSymbol, accountCurrency);
    if (!pair) {
      toast.show("Type a pair like ETHUSD or SOL/USDT.", "error");
      return;
    }
    const existing = instruments.find((i) => i.symbol === pair.symbol);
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
    setInstruments((list) => [...list, res.data].sort((a, b) => a.symbol.localeCompare(b.symbol)));
    set("instrumentId", res.data.id);
    setNewSymbol("");
    toast.show(`Added ${pair.symbol}`, "success");
  }

  async function quickAddMistake() {
    const name = newTag.trim();
    if (!name) return;
    const res = await createMistakeTagAction({ name, description: "", active: true });
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    setMistakeTags((tags) => [...tags, { id: res.data.id, name }]);
    set("mistakeTagIds", [...form.mistakeTagIds, res.data.id]);
    setNewTag("");
  }

  const toggleSection = (key: SectionKey) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const sectionHasError = (key: SectionKey) => errors.some((e) => (SECTION_OF_FIELD[e.field ?? ""] ?? "execution") === key);
  const quantityLabel = assetClass === "forex" ? "Lot size" : `Quantity (${instrument?.quantityUnit ?? "units"})`;
  const priceStep = instrument ? String(10 ** -instrument.pricePrecision) : "any";

  /* -------------------------------- Render -------------------------------- */
  return (
    <div ref={formRef} className="space-y-6">
      {serverError ? <Notice tone="error">{serverError}</Notice> : null}
      {!options.accounts.length ? (
        <Notice tone="warning">
          There is no {assetClass === "forex" ? "Forex" : "crypto"} account yet.{" "}
          <Link className="underline" href="/accounts/new">
            Add an account
          </Link>{" "}
          first.
        </Notice>
      ) : null}
      {assetClass === "forex" && !instruments.length ? (
        <Notice tone="warning">
          No active Forex pair is set up.{" "}
          <Link className="underline" href="/instruments">
            Add the pairs you trade
          </Link>{" "}
          on the Instruments page.
        </Notice>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-4">
          {/* ------------------------------ Execution ------------------------------ */}
          <FormSection title="Execution" open={open.execution} onToggle={() => toggleSection("execution")} flagged={sectionHasError("execution")}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="accountId" label="Account" error={errorFor("accountId")} hint={account ? `${account.currency} account${account.firmName ? ` · ${account.firmName}` : ""}` : undefined}>
                <Select value={form.accountId} onChange={(e) => chooseAccount(e.target.value)} aria-invalid={!!errorFor("accountId")}>
                  <option value="">Choose an account…</option>
                  {options.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nickname} ({a.currency})
                    </option>
                  ))}
                </Select>
              </F>
              <F field="phaseId" label="Phase" error={errorFor("phaseId")}>
                <Select value={form.phaseId} onChange={(e) => set("phaseId", e.target.value)} disabled={!account}>
                  <option value="">No phase</option>
                  {account?.phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.status})
                    </option>
                  ))}
                </Select>
              </F>
              <F
                field="instrumentId"
                label={assetClass === "forex" ? "Pair" : "Instrument"}
                error={errorFor("instrumentId")}
                hint={
                  instrument
                    ? assetClass === "forex"
                      ? `Lot ${instrument.contractSize.toLocaleString("en-US")} ${instrument.baseAsset} · pip ${instrument.pipSize ?? forexSpec?.pipSize}`
                      : `Contract ${instrument.contractSize} · settles in ${instrument.settlementCurrency}`
                    : undefined
                }
              >
                <Select value={form.instrumentId} onChange={(e) => set("instrumentId", e.target.value)} aria-invalid={!!errorFor("instrumentId")}>
                  <option value="">{assetClass === "forex" ? "Choose a pair…" : "Choose an instrument…"}</option>
                  {instruments.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.symbol}
                      {assetClass === "crypto" ? ` — ${i.marketType}${i.contractType === "inverse" ? " / inverse" : ""}` : ""}
                      {!i.active ? " (inactive)" : ""}
                    </option>
                  ))}
                </Select>
              </F>
              <F field="direction" label="Direction">
                <div className="grid grid-cols-2" role="radiogroup" aria-label="Direction">
                  {(["long", "short"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={form.direction === d}
                      onClick={() => set("direction", d)}
                      className={cx(
                        "h-10 border text-sm font-medium capitalize transition-colors first:border-r-0",
                        form.direction === d ? "border-ink bg-ink text-paper" : "border-rule-soft text-ink hover:border-ink",
                      )}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </F>
              <F field="status" label="Status">
                <Select value={form.status} onChange={(e) => set("status", e.target.value as TradeFormInitial["status"])}>
                  <option value="closed">Closed</option>
                  <option value="open">Open</option>
                  <option value="cancelled">Cancelled</option>
                </Select>
              </F>
              <F field="tradeDate" label="Trade date" hint="Blank = the open time's date in your journal time zone.">
                <Input type="date" value={form.tradeDate} onChange={(e) => set("tradeDate", e.target.value)} />
              </F>
              <F field="openedAt" label="Opened" error={errorFor("openedAt")}>
                <DateTimeInput value={form.openedAt} hydrated={hydrated} onChange={(v) => set("openedAt", v)} invalid={!!errorFor("openedAt")} />
              </F>
              {form.status !== "open" ? (
                <F field="closedAt" label="Closed" error={errorFor("closedAt")}>
                  <DateTimeInput value={form.closedAt} hydrated={hydrated} onChange={(v) => set("closedAt", v)} invalid={!!errorFor("closedAt")} />
                </F>
              ) : null}
            </div>

            {assetClass === "crypto" ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Field label="Not listed? Add a pair">
                  <Input
                    value={newSymbol}
                    onChange={(e) => setNewSymbol(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        void quickAddInstrument();
                      }
                    }}
                    placeholder="ETHUSD, SOL/USDT…"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-52 font-mono uppercase"
                  />
                </Field>
                <Button variant="secondary" onClick={() => void quickAddInstrument()} disabled={addingSymbol || !newSymbol.trim()} loading={addingSymbol}>
                  Add
                </Button>
                <p className="meta w-full normal-case">Added as a linear perpetual, 1 coin per contract; adjust under Instruments.</p>
              </div>
            ) : null}

            <SubHead>Prices & size</SubHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="entryPrice" label="Entry price" error={errorFor("entryPrice")}>
                <Input inputMode="decimal" step={priceStep} value={form.entryPrice} onChange={(e) => set("entryPrice", e.target.value)} aria-invalid={!!errorFor("entryPrice")} />
              </F>
              {form.status !== "open" ? (
                <F field="exitPrice" label="Exit price" error={errorFor("exitPrice")}>
                  <Input inputMode="decimal" value={form.exitPrice} onChange={(e) => set("exitPrice", e.target.value)} aria-invalid={!!errorFor("exitPrice")} />
                </F>
              ) : null}
              <F field="quantity" label={quantityLabel} error={errorFor("quantity")}>
                <Input inputMode="decimal" value={form.quantity} onChange={(e) => set("quantity", e.target.value)} aria-invalid={!!errorFor("quantity")} />
                {assetClass === "forex" ? (
                  <div className="mt-1.5 flex gap-1">
                    {[
                      ["1", "Standard"],
                      ["0.1", "Mini"],
                      ["0.01", "Micro"],
                    ].map(([v, l]) => (
                      <button key={v} type="button" className="label border border-rule-soft px-1.5 py-0.5 hover:border-ink" onClick={() => set("quantity", v)}>
                        {l} {v}
                      </button>
                    ))}
                  </div>
                ) : null}
              </F>
              <F field="stopLoss" label="Stop loss" error={errorFor("stopLoss") ?? blockingFor("stopLoss")}>
                <Input inputMode="decimal" value={form.stopLoss} onChange={(e) => set("stopLoss", e.target.value)} />
              </F>
              <F field="takeProfit" label="Take profit">
                <Input inputMode="decimal" value={form.takeProfit} onChange={(e) => set("takeProfit", e.target.value)} />
              </F>
              {assetClass === "crypto" ? (
                <F field="contractSize" label="Contract size override" hint={`Instrument default: ${instrument?.contractSize ?? "—"}`}>
                  <Input inputMode="decimal" value={form.contractSize} onChange={(e) => set("contractSize", e.target.value)} />
                </F>
              ) : null}
            </div>

            <SubHead>Risk</SubHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="riskBasis" label="Initial risk from">
                <Select value={form.riskBasis} onChange={(e) => set("riskBasis", e.target.value as "stop_loss" | "manual")}>
                  <option value="stop_loss">The stop loss</option>
                  <option value="manual">Entered by hand</option>
                </Select>
              </F>
              {form.riskBasis === "manual" ? (
                <F field="manualRisk" label={`Initial risk (${accountCurrency})`}>
                  <Input inputMode="decimal" value={form.manualRisk} onChange={(e) => set("manualRisk", e.target.value)} />
                </F>
              ) : null}
              <F field="balanceAtEntry" label="Balance at entry" hint="For risk %. Leave blank if unknown.">
                <Input
                  inputMode="decimal"
                  value={form.balanceAtEntry}
                  onChange={(e) => set("balanceAtEntry", e.target.value)}
                  placeholder={account?.recordedBalance != null ? String(account.recordedBalance) : undefined}
                />
              </F>
              {assetClass === "crypto" ? (
                <>
                  <F field="leverage" label="Leverage (×)" hint="For margin only; never changes size or P&L.">
                    <Input inputMode="decimal" value={form.leverage} onChange={(e) => set("leverage", e.target.value)} />
                  </F>
                  <F field="liquidationPrice" label="Liquidation price" hint="From your platform; never estimated.">
                    <Input inputMode="decimal" value={form.liquidationPrice} onChange={(e) => set("liquidationPrice", e.target.value)} />
                  </F>
                </>
              ) : null}
            </div>

            <SubHead>Result & costs</SubHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="pnlSource" label="P&L">
                <Select value={form.pnlSource} onChange={(e) => set("pnlSource", e.target.value as TradeFormInitial["pnlSource"])}>
                  <option value="calculated">Calculate from prices</option>
                  <option value="manual_net">Broker&apos;s final P&amp;L (after costs)</option>
                  <option value="manual">Broker&apos;s gross P&amp;L (before costs)</option>
                </Select>
              </F>
              {form.pnlSource !== "calculated" ? (
                <F field="manualGross" label={`${form.pnlSource === "manual_net" ? "Final" : "Gross"} P&L (${accountCurrency})`} hint="Exactly as your broker shows it.">
                  <Input inputMode="decimal" value={form.manualGross} onChange={(e) => set("manualGross", e.target.value)} />
                </F>
              ) : null}
              {assetClass === "forex" ? (
                <>
                  <F
                    field="commission"
                    label={`Commission (${accountCurrency})`}
                    hint={[
                      suggestedCommission != null ? `Pair rate × lots = ${suggestedCommission}.` : "A positive cost.",
                      position.fillFees ? `Fill fees of ${fmt(position.fillFees, accountCurrency)} are added on top: ${fmt(forexCommission, accountCurrency)} in total.` : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <div className="flex gap-1.5">
                      <Input inputMode="decimal" value={form.commission} onChange={(e) => set("commission", e.target.value)} />
                      {suggestedCommission != null && form.commission !== String(suggestedCommission) ? (
                        <Button size="sm" variant="ghost" className="h-10" onClick={() => set("commission", String(suggestedCommission))}>
                          Use
                        </Button>
                      ) : null}
                    </div>
                  </F>
                  <F field="swap" label={`Swap (${accountCurrency})`} hint="Signed: + received, − paid.">
                    <Input inputMode="decimal" value={form.swap} onChange={(e) => set("swap", e.target.value)} />
                  </F>
                </>
              ) : (
                <>
                  <F
                    field="fees"
                    label={`Fees (total, ${accountCurrency})`}
                    error={errorFor("fees") ?? blockingFor("fees")}
                    hint={
                      position.fillFees
                        ? `Fill fees of ${fmt(position.fillFees, accountCurrency)} are added on top of what you enter here (blank = the fill fees only): ${fmt(cryptoFees?.total, accountCurrency)} in total.`
                        : estimatedEntryFee != null
                          ? `Blank = estimated from the rates (entry ≈ ${round(estimatedEntryFee, 6)} ${instrument?.settlementCurrency})`
                          : "Blank = estimated from the instrument's rates."
                    }
                  >
                    <Input inputMode="decimal" value={form.fees} onChange={(e) => set("fees", e.target.value)} />
                  </F>
                  <F field="funding" label="Funding" hint="Signed: + received, − paid.">
                    <Input inputMode="decimal" value={form.funding} onChange={(e) => set("funding", e.target.value)} />
                  </F>
                  <F field="entryLiquidity" label="Entry / exit fill">
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select aria-label="Entry fill" value={form.entryLiquidity} onChange={(e) => set("entryLiquidity", e.target.value as "maker" | "taker")}>
                        <option value="taker">Taker</option>
                        <option value="maker">Maker</option>
                      </Select>
                      <Select aria-label="Exit fill" value={form.exitLiquidity} onChange={(e) => set("exitLiquidity", e.target.value as "maker" | "taker")}>
                        <option value="taker">Taker</option>
                        <option value="maker">Maker</option>
                      </Select>
                    </div>
                  </F>
                  <F field="makerFees" label="Maker fees (breakdown)">
                    <Input inputMode="decimal" value={form.makerFees} onChange={(e) => set("makerFees", e.target.value)} />
                  </F>
                  <F field="takerFees" label="Taker fees (breakdown)">
                    <Input inputMode="decimal" value={form.takerFees} onChange={(e) => set("takerFees", e.target.value)} />
                  </F>
                </>
              )}
              <F field="otherCosts" label={`Other costs (${accountCurrency})`}>
                <Input inputMode="decimal" value={form.otherCosts} onChange={(e) => set("otherCosts", e.target.value)} />
              </F>
              {needsForexRate && forexSpec ? (
                <F
                  field="quoteToAccountRate"
                  label={`${forexSpec.quoteCurrency} → ${accountCurrency} rate`}
                  error={errorFor("quoteToAccountRate") ?? blockingFor("quoteToAccountRate")}
                  hint={`1 ${forexSpec.quoteCurrency} = ? ${accountCurrency}. Needed because the account is in neither ${forexSpec.baseCurrency} nor ${forexSpec.quoteCurrency}; never fetched or guessed.`}
                >
                  <Input inputMode="decimal" value={form.quoteToAccountRate} onChange={(e) => set("quoteToAccountRate", e.target.value)} />
                </F>
              ) : null}
              {assetClass === "crypto" && instrument && instrument.settlementCurrency.toUpperCase() !== accountCurrency.toUpperCase() ? (
                <F
                  field="settlementToAccountRate"
                  label={`${instrument.settlementCurrency} → ${accountCurrency} rate`}
                  error={errorFor("settlementToAccountRate") ?? blockingFor("settlementToAccountRate")}
                >
                  <Input inputMode="decimal" value={form.settlementToAccountRate} onChange={(e) => set("settlementToAccountRate", e.target.value)} />
                </F>
              ) : null}
            </div>

            <FillsEditor
              fills={form.fills}
              hydrated={hydrated}
              onChange={(fills) => set("fills", fills)}
              currency={accountCurrency}
              error={errorFor("fills") ?? blockingFor("fills")}
              feeNote={
                position.fillFees
                  ? `Fill fees (${fmt(position.fillFees, accountCurrency)}) are added on top of the ${assetClass === "forex" ? "commission" : "fees"} entered above.`
                  : null
              }
            />
          </FormSection>

          {/* ------------------------- Strategy & analysis ------------------------- */}
          <FormSection title="Strategy & analysis" open={open.strategy} onToggle={() => toggleSection("strategy")} flagged={sectionHasError("strategy")}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="timeframe" label="Timeframe">
                <Select value={form.timeframe} onChange={(e) => set("timeframe", e.target.value)}>
                  <option value="">—</option>
                  {TIMEFRAMES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </F>
              {assetClass === "forex" ? (
                <F field="session" label="Session" hint="Auto: from the open time and your session hours.">
                  <Select value={form.session} onChange={(e) => set("session", e.target.value as TradeFormInitial["session"])}>
                    <option value="auto">Auto-detect</option>
                    {FOREX_SESSIONS.map((s) => (
                      <option key={s} value={s}>
                        {SESSION_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                </F>
              ) : null}
              <F field="marketBias" label="Market bias">
                <SuggestInput value={form.marketBias} onChange={(v) => set("marketBias", v)} suggestions={options.vocabulary.marketBias} maxLength={60} />
              </F>
              <F field="entryModel" label="Entry model" hint="Suggestions only; write it your way.">
                <SuggestInput value={form.entryModel} onChange={(v) => set("entryModel", v)} suggestions={options.vocabulary.entryModels} maxLength={80} />
              </F>
            </div>
            <div className="mt-4 space-y-2" data-field="strategyIds">
              <p className="label">Strategies &amp; setups</p>
              {options.strategies.length ? (
                <div className="flex flex-wrap gap-2">
                  {options.strategies.map((s) => (
                    <ToggleChip
                      key={s.id}
                      checked={form.strategyIds.includes(s.id)}
                      onChange={(on) => set("strategyIds", on ? [...form.strategyIds, s.id] : form.strategyIds.filter((x) => x !== s.id))}
                    >
                      {s.name} <span className="meta normal-case">{s.kind}</span>
                    </ToggleChip>
                  ))}
                </div>
              ) : (
                <p className="text-[0.8125rem] text-muted">
                  No strategies yet. <Link className="underline" href="/strategies">Add your strategies and setups</Link> to tag trades with them.
                </p>
              )}
            </div>
            <div className="mt-4 grid gap-4">
              <F field="thesis" label="Thesis" hint="The idea in a sentence or two: why this trade, here, now.">
                <Textarea className="min-h-16" maxLength={1000} value={form.thesis} onChange={(e) => set("thesis", e.target.value)} />
              </F>
              <div className="grid gap-4 sm:grid-cols-2">
                <F field="entryReason" label="Entry reasoning">
                  <Textarea maxLength={2000} value={form.entryReason} onChange={(e) => set("entryReason", e.target.value)} />
                </F>
                <F field="exitReason" label="Exit reasoning">
                  <Textarea maxLength={2000} value={form.exitReason} onChange={(e) => set("exitReason", e.target.value)} />
                </F>
              </div>
            </div>
          </FormSection>

          {/* ------------------------ Psychology & execution ------------------------ */}
          <FormSection title="Psychology & execution" open={open.psychology} onToggle={() => toggleSection("psychology")} flagged={sectionHasError("psychology")}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="planFollowed" label="Followed the plan">
                <Select value={form.planFollowed} onChange={(e) => set("planFollowed", e.target.value as TradeFormInitial["planFollowed"])}>
                  <option value="">—</option>
                  {PLAN_FOLLOWED.map((p) => (
                    <option key={p} value={p}>
                      {p === "partial" ? "Partly" : p[0].toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </Select>
              </F>
              <F field="followedRules" label="Followed the rules">
                <Select
                  value={form.followedRules === null ? "" : form.followedRules ? "yes" : "no"}
                  onChange={(e) => set("followedRules", e.target.value === "" ? null : e.target.value === "yes")}
                >
                  <option value="">—</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </Select>
              </F>
              <div className="hidden lg:block" />
              {(["emotionBefore", "emotionDuring", "emotionAfter"] as const).map((k) => (
                <F key={k} field={k} label={k === "emotionBefore" ? "Feeling before" : k === "emotionDuring" ? "Feeling during" : "Feeling after"}>
                  <SuggestInput value={form[k]} onChange={(v) => set(k, v)} suggestions={options.vocabulary.emotions} maxLength={40} />
                </F>
              ))}
              <F field="executionRating" label="Execution (1–5)">
                <Rating value={form.executionRating} onChange={(v) => set("executionRating", v)} label="Execution rating" />
              </F>
              <F field="disciplineRating" label="Discipline (1–5)">
                <Rating value={form.disciplineRating} onChange={(v) => set("disciplineRating", v)} label="Discipline rating" />
              </F>
            </div>
            <div className="mt-4 space-y-2" data-field="mistakeTagIds">
              <p className="label">Mistakes</p>
              <div className="flex flex-wrap gap-2">
                {mistakeTags.map((t) => (
                  <ToggleChip
                    key={t.id}
                    checked={form.mistakeTagIds.includes(t.id)}
                    onChange={(on) => set("mistakeTagIds", on ? [...form.mistakeTagIds, t.id] : form.mistakeTagIds.filter((x) => x !== t.id))}
                  >
                    {t.name}
                  </ToggleChip>
                ))}
                {!mistakeTags.length ? <p className="text-[0.8125rem] text-muted">No mistake tags yet.</p> : null}
              </div>
              <div className="flex max-w-sm gap-2">
                <Input
                  placeholder="New mistake tag"
                  value={newTag}
                  maxLength={60}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      void quickAddMistake();
                    }
                  }}
                />
                <Button variant="secondary" onClick={() => void quickAddMistake()} disabled={!newTag.trim()}>
                  Add
                </Button>
              </div>
            </div>
            <SubHead>How far it moved (optional)</SubHead>
            <p className="-mt-2 mb-3 text-[0.8125rem] text-muted">Copy these from your platform if it shows them. They are never guessed from entry and exit.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <F field="mae" label={`Worst point against you, MAE (${accountCurrency})`} hint="Biggest open loss before closing, e.g. 150.">
                <Input inputMode="decimal" value={form.mae} onChange={(e) => set("mae", e.target.value)} />
              </F>
              <F field="mfe" label={`Best point in your favour, MFE (${accountCurrency})`} hint="Biggest open profit before closing, e.g. 400.">
                <Input inputMode="decimal" value={form.mfe} onChange={(e) => set("mfe", e.target.value)} />
              </F>
            </div>
          </FormSection>

          {/* ------------------------------ Screenshots ------------------------------ */}
          <FormSection
            title={`Screenshots${form.media.length ? ` (${form.media.length})` : ""}`}
            open={open.screenshots}
            onToggle={() => toggleSection("screenshots")}
            flagged={sectionHasError("screenshots")}
          >
            <TradeMediaEditor
              value={form.media}
              onChange={(media) => set("media", media)}
              mediaMap={mediaMap}
              onMediaLoaded={(items) => setMediaMap((m) => ({ ...m, ...Object.fromEntries(items.map((i) => [i.id, i])) }))}
            />
          </FormSection>

          {/* --------------------------------- Notes --------------------------------- */}
          <FormSection title="Notes" open={open.notes} onToggle={() => toggleSection("notes")} flagged={sectionHasError("notes")}>
            <div className="grid gap-4">
              <F field="notes" label="Notes">
                <Textarea maxLength={5000} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
              </F>
              <F field="lesson" label="Lesson">
                <Textarea maxLength={2000} value={form.lesson} onChange={(e) => set("lesson", e.target.value)} />
              </F>
              <F field="privateNotes" label="Private notes" hint="Never included in a share, even when the trade is shared.">
                <Textarea maxLength={5000} value={form.privateNotes} onChange={(e) => set("privateNotes", e.target.value)} />
              </F>
            </div>
          </FormSection>
        </div>

        {/* ------------------------------- Sidebar ------------------------------- */}
        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <section className="border border-rule-soft bg-paper" aria-label="Live calculation">
            <div className="border-b border-rule-soft px-4 py-3">
              <h2 className="label text-ink">Live figures</h2>
              <p className="mt-0.5 text-[0.75rem] text-muted">Recomputed by the server on save.</p>
            </div>
            <dl className="divide-y divide-rule-soft text-sm">
              {assetClass === "forex" ? (
                <>
                  <PreviewRow label="Pips" value={forexResult?.pips != null ? signed(forexResult.pips, "", 1) : "—"} />
                  <PreviewRow label="Pip value" value={fmt(forexResult?.pipValue, accountCurrency)} />
                </>
              ) : (
                <PreviewRow label="Margin used" value={fmt(cryptoResult?.marginUsed, accountCurrency)} />
              )}
              <PreviewRow label="Gross P&L" value={signed(result?.gross, accountCurrency)} />
              <PreviewRow label="Net P&L" value={signed(result?.net, accountCurrency)} strong />
              <PreviewRow label="Initial risk" value={fmt(result?.initialRisk, accountCurrency)} />
              <PreviewRow label="Risk" value={result?.riskPct != null ? `${fmt(result.riskPct, "", 2)}%` : "—"} />
              <PreviewRow label="Planned R:R" value={result?.plannedRR != null ? `${fmt(result.plannedRR, "", 2)}R` : "—"} />
              <PreviewRow label="Actual R" value={result?.realizedR != null ? `${signed(result.realizedR, "", 2)}R` : "—"} strong />
            </dl>
            {result?.conversion ? (
              <p className="border-t border-rule-soft px-4 py-2 text-[0.75rem] text-muted">
                Converted {result.conversion.from}→{result.conversion.to}: {result.conversion.method}.
              </p>
            ) : null}
            {allIssues.length ? (
              <ul className="space-y-1 border-t border-rule-soft px-4 py-2">
                {allIssues.map((i) => (
                  <li key={i.field + i.message} className={cx("text-[0.8125rem]", i.severity === "info" ? "text-muted" : "text-danger")}>
                    {i.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {!instrument ? <p className="border-t border-rule-soft px-4 py-2 text-[0.8125rem] text-muted">Choose {assetClass === "forex" ? "a pair" : "an instrument"} to see figures.</p> : null}
          </section>

          <div className="flex flex-col gap-2">
            <Button variant="primary" loading={saving} onClick={submit}>
              {isEdit ? "Save changes" : "Log trade"}
            </Button>
            <p className="text-center text-[0.75rem] text-muted">
              or press <kbd className="font-mono">Ctrl</kbd>+<kbd className="font-mono">Enter</kbd>
            </p>
            {cancelHref ? (
              <Link href={cancelHref} className="label py-1 text-center text-muted hover:text-ink">
                Cancel
              </Link>
            ) : null}
          </div>

          {isEdit ? (
            <div className="flex flex-col gap-2 border-t border-rule-soft pt-4">
              <Button
                variant="secondary"
                loading={busy}
                onClick={() =>
                  startBusy(async () => {
                    const res = await duplicateTradeAction(initial.id!);
                    if (!res.ok) {
                      toast.show(res.error, "error");
                      return;
                    }
                    toast.show("Duplicated — editing the copy", "success");
                    router.push(`/${assetClass}/trades/${res.data.id}?edit=1`);
                  })
                }
              >
                Duplicate
              </Button>
              <Button variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
                Delete trade
              </Button>
            </div>
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          startBusy(async () => {
            const res = await deleteTradeAction(initial.id!);
            setConfirmDelete(false);
            if (!res.ok) {
              toast.show(res.error, "error");
              return;
            }
            setDirty(false);
            toast.show("Trade deleted", "success");
            router.push("/trades");
            router.refresh();
          })
        }
        title="Delete this trade?"
        description="Its fills, screenshot links and tags go with it. This cannot be undone."
        confirmLabel="Delete trade"
        loading={busy}
      />
    </div>
  );
}

/* ------------------------------ Small pieces ------------------------------ */

function FormSection({ title, open, onToggle, flagged, children }: { title: string; open: boolean; onToggle: () => void; flagged?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className={cx("border bg-paper", flagged ? "border-danger/60" : "border-rule-soft")}>
      <h2>
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={id} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left">
          <span className="label text-ink">
            {title}
            {flagged ? <span className="ml-2 text-danger">needs attention</span> : null}
          </span>
          <span aria-hidden className={cx("text-muted transition-transform duration-200", open && "rotate-180")}>
            ▾
          </span>
        </button>
      </h2>
      <div id={id} className={cx("grid transition-[grid-template-rows] duration-200", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="overflow-hidden" inert={!open}>
          <div className="border-t border-rule-soft px-5 py-5">{children}</div>
        </div>
      </div>
    </section>
  );
}

function SubHead({ children }: { children: ReactNode }) {
  return <h3 className="label mb-3 mt-6 border-t border-rule-soft pt-4 text-muted">{children}</h3>;
}

/** Field wrapper that marks its control for focus-on-error. */
function F({ field, ...props }: { field: string } & Parameters<typeof Field>[0]) {
  return (
    <div data-field={field}>
      <Field {...props} />
    </div>
  );
}

function PreviewRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className={cx("font-mono tabular", strong ? "font-semibold text-ink" : "text-ink-2")}>{value}</dd>
    </div>
  );
}

function DateTimeInput({ value, onChange, hydrated, invalid }: { value: string; onChange: (iso: string) => void; hydrated: boolean; invalid?: boolean }) {
  // Before hydration the browser's time zone is unknown: render an inert placeholder rather than a wrong time.
  if (!hydrated) return <Input type="datetime-local" disabled value="" readOnly />;
  return (
    <div className="flex gap-1.5">
      <Input type="datetime-local" value={isoToLocalInput(value)} onChange={(e) => onChange(localInputToIso(e.target.value))} aria-invalid={invalid} />
      <Button size="sm" variant="ghost" className="h-10" onClick={() => onChange(new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString())} title="Set to now">
        Now
      </Button>
    </div>
  );
}

function SuggestInput({ value, onChange, suggestions, maxLength }: { value: string; onChange: (v: string) => void; suggestions: string[]; maxLength?: number }) {
  const id = useId();
  return (
    <>
      <Input list={id} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
      <datalist id={id}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  );
}

function ToggleChip({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx("flex items-center gap-1.5 border px-2.5 py-1.5 text-sm transition-colors", checked ? "border-ink bg-ink text-paper" : "border-rule-soft text-ink hover:border-ink")}
    >
      {children}
    </button>
  );
}

function Rating({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === String(n)}
          onClick={() => onChange(value === String(n) ? "" : String(n))}
          className={cx(
            "size-10 border font-mono text-sm transition-colors",
            Number(value) >= n ? "border-ink bg-ink text-paper" : "border-rule-soft text-ink hover:border-ink",
          )}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

function FillsEditor({
  fills,
  onChange,
  hydrated,
  currency,
  error,
  feeNote,
}: {
  fills: FillRow[];
  onChange: (fills: FillRow[]) => void;
  hydrated: boolean;
  currency: string;
  error?: string | null;
  feeNote?: string | null;
}) {
  function update(i: number, patch: Partial<FillRow>) {
    onChange(fills.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  }
  return (
    <div className="mt-6 space-y-2 border-t border-rule-soft pt-4" data-field="fills">
      <div className="flex items-center justify-between">
        <h3 className="label text-muted">Partial entries / exits (optional)</h3>
        <Button size="sm" variant="ghost" onClick={() => onChange([...fills, { side: fills.length ? "exit" : "entry", executedAt: "", price: "", quantity: "", fee: "0", note: "" }])}>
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
                <th className="label py-1.5">Fee ({currency})</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {fills.map((f, i) => (
                <tr key={i} className="border-b border-rule-soft">
                  <td className="py-1.5 pr-2">
                    <Select aria-label="Side" value={f.side} onChange={(e) => update(i, { side: e.target.value as "entry" | "exit" })}>
                      <option value="entry">Entry</option>
                      <option value="exit">Exit</option>
                    </Select>
                  </td>
                  <td className="py-1.5 pr-2">
                    {hydrated ? (
                      <Input aria-label="Time" type="datetime-local" value={isoToLocalInput(f.executedAt)} onChange={(e) => update(i, { executedAt: localInputToIso(e.target.value) })} />
                    ) : (
                      <Input type="datetime-local" disabled readOnly value="" />
                    )}
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input aria-label="Price" inputMode="decimal" value={f.price} onChange={(e) => update(i, { price: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input aria-label="Quantity" inputMode="decimal" value={f.quantity} onChange={(e) => update(i, { quantity: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input aria-label="Fee" inputMode="decimal" value={f.fee} onChange={(e) => update(i, { fee: e.target.value })} />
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
          <p className="mt-1 text-[0.8125rem] text-muted">
            With fills, the entry/exit price and size are their averages. A closed trade&apos;s exit fills must add up to its entry fills.
          </p>
          {feeNote ? <p className="mt-1 text-[0.8125rem] text-ink-2">{feeNote}</p> : null}
          {error ? (
            <p role="alert" className="mt-1 text-[0.8125rem] text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted">Scaled in or out? Add each fill and the averages are used.</p>
      )}
    </div>
  );
}

