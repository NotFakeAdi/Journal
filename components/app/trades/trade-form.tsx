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
import { createCryptoTradeAction, createForexTradeAction, duplicateTradeAction, updateCryptoTradeAction, updateForexTradeAction } from "@/lib/journal/actions/trades";
import { useDeleteTradeWithUndo } from "./undo-delete";
import { createMistakeTagAction } from "@/lib/journal/actions/tags";
import { createCryptoInstrumentAction } from "@/lib/journal/actions/instruments";
import { calculateCrypto, feeFromRate, guessCryptoPair, resolveCryptoFees, type CryptoSpec } from "@/lib/journal/calc/crypto";
import { blockingIssues, grossFromNet, round, type CalcIssue } from "@/lib/journal/calc/common";
import type { FieldIssue } from "@/lib/journal/account-validation";
import {
  fillKey,
  formatPlaces,
  issueKeyForServerField,
  joinTags,
  mediaKey,
  normalizeTimeframe,
  parseTradeSuggestion,
  parseTypedNumber,
  splitTags,
  TAG_LIMITS,
  tradeIssueLabel,
  validateTrade,
  type FillColumn,
  type MediaColumn,
  type TradeIssueKey,
  type TradeIssues,
} from "@/lib/journal/trade-validation";
import { resolvePosition, summarizeFills } from "@/lib/journal/calc/fills";
import {
  contractSizeWarning,
  detectRiskSize,
  detectSizeUnit,
  isMoneyToken,
  marginFor,
  quantityToQuote,
  quoteAmountFor,
  quoteToQuantity,
  riskAmountFor,
  riskAmountText,
  riskToQuantity,
  roundingMatters,
  sizeTokens,
  sizeUnitLabel,
  sizingNeedsPrice,
  type RiskSizing,
  type RiskToQuantity,
  type SizeUnit,
  type SizingSpec,
} from "@/lib/journal/calc/sizing";
import { calculateForex, forexSpecFromInstrument, needsQuoteRate } from "@/lib/journal/calc/forex";
import { ENTRY_MODEL_SUGGESTIONS, FOREX_SESSIONS, PLAN_FOLLOWED, SESSION_LABELS, TIMEFRAMES } from "@/lib/journal/constants";
import type { TradeOptions } from "@/lib/journal/server/trade-options";
import type { MediaItem } from "@/lib/media/service";
import { TradeMediaEditor } from "@/components/app/media/trade-media-editor";
import { ErrorSummary, IssueText, useLiveIssues } from "@/components/ui/field-issues";
import { TagInput } from "@/components/ui/tag-input";
import { useToast } from "@/components/ui/toast";
import { Button, cx, Field, Input, Notice, Select, Textarea } from "@/components/ui/ui";
import { CONFLUENCE_SUGGESTIONS, isoToLocalInput, localInputToIso, type FillRow, type TradeFormInitial } from "./trade-form-types";

export type { FillRow, TradeFormInitial, TradeMediaRow } from "./trade-form-types";

const num = (s: string): number | undefined => {
  const n = Number(s.replace(/,/g, "."));
  return s.trim() !== "" && Number.isFinite(n) ? n : undefined;
};

/** The current minute (epoch ms) once hydrated, 0 before; re-renders every 30 s so "in the future" checks stay current. */
function useNowMinute() {
  return useSyncExternalStore(
    (onChange) => {
      const t = setInterval(onChange, 30_000);
      return () => clearInterval(t);
    },
    () => Math.floor(Date.now() / 60_000) * 60_000,
    () => 0,
  );
}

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

/** Joins word lists, first spelling wins, without case duplicates. */
function mergeWords(...lists: readonly (readonly string[])[]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) for (const w of list) if (w.trim() && !seen.has(w.trim().toLowerCase())) seen.set(w.trim().toLowerCase(), w.trim());
  return [...seen.values()];
}

type SectionKey = "execution" | "strategy" | "psychology" | "screenshots" | "notes";

const SECTION_OF_FIELD: Record<string, SectionKey> = {
  timeframe: "strategy",
  marketBias: "strategy",
  entryModel: "strategy",
  entryModels: "strategy",
  analysisTimeframes: "strategy",
  confluences: "strategy",
  thesis: "strategy",
  entryReason: "strategy",
  exitReason: "strategy",
  strategyIds: "strategy",
  mistakeTagIds: "psychology",
  emotionBefore: "psychology",
  emotionDuring: "psychology",
  emotionAfter: "psychology",
  executionRating: "psychology",
  disciplineRating: "psychology",
  mae: "psychology",
  mfe: "psychology",
  notes: "notes",
  lesson: "notes",
  privateNotes: "notes",
  media: "screenshots",
};

/** Which collapsible section holds a field (fills sit in Execution, screenshot rows in Screenshots). */
function sectionOf(key: string): SectionKey {
  if (key.startsWith("media")) return "screenshots";
  return SECTION_OF_FIELD[key] ?? "execution";
}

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
  const now = useNowMinute();
  const formId = useId();
  /** DOM id of a field's input (for the error summary and focus-on-error). */
  const fid = (key: string) => `${formId}-${key}`;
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
  /** Rejections from the server, shown on their field until it is edited. */
  const [serverIssues, setServerIssues] = useState<TradeIssues>({});
  const [saving, startSaving] = useTransition();
  const [busy, startBusy] = useTransition();
  const deleteWithUndo = useDeleteTradeWithUndo();
  const [dirty, setDirty] = useState(false);

  const [serverError, setServerError] = useState<string | null>(null);
  /** "Read as USD": shown when the typed size named its unit and the switch followed it. */
  const [sizeNote, setSizeNote] = useState<string | null>(null);

  function set<K extends keyof TradeFormInitial>(key: K, value: TradeFormInitial[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
    clearServerIssue(key);
  }
  function clearServerIssue(key: string) {
    setServerIssues((prev) => {
      const drop = (k: string) => k === key || (key === "fills" && k.startsWith("fill.")) || (key === "media" && k.startsWith("media."));
      if (!Object.keys(prev).some(drop)) return prev;
      return Object.fromEntries(Object.entries(prev).filter(([k]) => !drop(k))) as TradeIssues;
    });
  }

  const account = options.accounts.find((a) => a.id === form.accountId);
  const instrument = instruments.find((i) => i.id === form.instrumentId) ?? null;
  const accountCurrency = account?.currency ?? "USD";
  const forexSpec = assetClass === "forex" && instrument ? forexSpecFromInstrument(instrument) : null;
  const needsForexRate = !!forexSpec && needsQuoteRate(forexSpec, accountCurrency);
  const contractType = (instrument?.contractType ?? "linear") as "linear" | "inverse";
  const fillInputs = form.fills
    .filter((f) => f.price && f.quantity && f.executedAt)
    .map((f) => ({ side: f.side, price: num(f.price) ?? 0, quantity: num(f.quantity) ?? 0, fee: num(f.fee) ?? 0 }));

  /* --------------------------------- Size --------------------------------- */
  // The size is typed as money (the quote currency, e.g. 654.91 USD) or in the
  // instrument's unit (BTC, contracts, lots). `quantity`, always in the
  // instrument's unit, is what every figure and the server use.
  const fillEntry = summarizeFills(fillInputs, contractType).averageEntry;
  /** The price a size in money converts at: the entry, or the entry fills' average. */
  const sizePrice = fillEntry ?? num(form.entryPrice) ?? null;
  const effectiveContractSize = assetClass === "forex" ? (instrument?.contractSize ?? 0) : (num(form.contractSize) ?? instrument?.contractSize ?? 0);
  const unitLabel = instrument ? sizeUnitLabel(assetClass, instrument.quantityUnit, instrument.baseAsset) : assetClass === "forex" ? "lots" : "units";
  const quoteCurrency = instrument ? instrument.quoteCurrency.toUpperCase() : accountCurrency;
  const sizingSpec: SizingSpec | null = instrument
    ? { kind: assetClass === "forex" ? "forex" : contractType, contractSize: effectiveContractSize, quantityPrecision: instrument.quantityPrecision, quoteCurrency, unitLabel }
    : null;
  const tokens = instrument ? sizeTokens({ assetClass, baseAsset: instrument.baseAsset, quoteCurrency: instrument.quoteCurrency, quantityUnit: instrument.quantityUnit }) : null;
  const sizeUnit: SizeUnit = sizingSpec ? form.sizeUnit : "base";
  const typedAmount = (() => {
    const d = tokens ? detectSizeUnit(form.sizeAmount, tokens) : null;
    const parsed = parseTypedNumber(d?.unit === "quote" ? d.amount : form.sizeAmount, { label: "size" });
    return parsed && "value" in parsed && parsed.value > 0 ? parsed.value : null;
  })();
  const conversion = sizeUnit === "quote" && sizingSpec && typedAmount !== null ? quoteToQuantity(sizingSpec, typedAmount, sizePrice) : null;

  // Size from risk: the risk typed in the account currency, the size worked out
  // from the entry (or the fills' average entry) and the stop, valued as the engine values risk.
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
  const riskSizing: RiskSizing | null =
    instrument && (forexSpec || cryptoSpec)
      ? {
          engine: forexSpec
            ? { assetClass: "forex", spec: forexSpec, rate: needsForexRate ? (num(form.quoteToAccountRate) ?? null) : null }
            : { assetClass: "crypto", spec: cryptoSpec as CryptoSpec, rate: num(form.settlementToAccountRate) ?? null },
          quantityPrecision: instrument.quantityPrecision,
          direction: form.direction,
          entry: sizePrice,
          stop: num(form.stopLoss) ?? null,
          accountCurrency,
        }
      : null;
  const sizedFromRisk = sizeUnit === "risk";
  /** The risk typed, in the account currency, when sizing from risk. */
  const typedRisk = (() => {
    if (!sizedFromRisk) return null;
    const read = riskAmountText(form.sizeAmount, accountCurrency);
    if (read.unknown) return null;
    const parsed = parseTypedNumber(read.amount, { label: "risk" });
    return parsed && "value" in parsed && parsed.value > 0 ? parsed.value : null;
  })();
  const riskSize: RiskToQuantity | null = sizedFromRisk && riskSizing && typedRisk !== null ? riskToQuantity(riskSizing, typedRisk) : null;
  // Sized from risk, R is measured against the risk typed: the initial risk is entered by hand as that amount.
  const riskBasis: TradeFormInitial["riskBasis"] = sizedFromRisk ? "manual" : form.riskBasis;
  const manualRiskValue = sizedFromRisk ? typedRisk : form.riskBasis === "manual" ? (num(form.manualRisk) ?? null) : null;

  /** The size in the instrument's unit, whichever unit was typed. */
  const quantityText =
    sizeUnit === "quote"
      ? conversion?.ok && sizingSpec
        ? formatPlaces(conversion.quantity, sizingSpec.quantityPrecision)
        : ""
      : sizedFromRisk
        ? riskSize?.ok && sizingSpec
          ? formatPlaces(riskSize.quantity, sizingSpec.quantityPrecision)
          : ""
        : form.quantity;
  const sized = { ...form, quantity: quantityText, sizeUnit, riskBasis };
  const sizeWarning =
    assetClass === "crypto" && instrument
      ? contractSizeWarning(
          { symbol: instrument.symbol, baseAsset: instrument.baseAsset, quantityUnit: instrument.quantityUnit, contractSize: effectiveContractSize },
          num(form.contractSize) !== undefined && num(form.contractSize) !== instrument.contractSize,
        )
      : null;

  /* ------------------------------ Live calc ------------------------------ */
  // Same rules as the server (server/trades.ts): fills set the averages and the size,
  // a closed trade's exit fills must match its entry fills, fill fees come on top.
  const position = resolvePosition({
    status: form.status,
    entry: num(form.entryPrice) ?? 0,
    exit: form.status === "open" ? null : (num(form.exitPrice) ?? null),
    quantity: num(quantityText) ?? 0,
    fills: fillInputs,
    contractType,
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
            manualRisk: manualRiskValue,
          },
          forexSpec,
        )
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
          manualRisk: manualRiskValue,
        },
        cryptoSpec,
      )
    : null;
  const result = forexResult ?? cryptoResult;
  /** Everything the preview found, fills and fees included; blocking ones stop the save (as on the server). */
  const allIssues: CalcIssue[] = [...position.issues, ...(cryptoFees?.issues ?? []), ...(result?.issues ?? [])];
  const blocking = blockingIssues(allIssues, form.status);
  const estimatedEntryFee =
    cryptoSpec && instrument && !form.fees && !form.makerFees && !form.takerFees && num(form.entryPrice) && num(quantityText)
      ? (() => {
          const rate = form.entryLiquidity === "maker" ? instrument.makerFeeRate : instrument.takerFeeRate;
          return typeof rate === "number" ? feeFromRate(cryptoSpec, num(form.entryPrice) as number, num(quantityText) as number, rate) : null;
        })()
      : null;
  const suggestedCommission =
    assetClass === "forex" && instrument?.commissionPerLot && num(quantityText) ? round(instrument.commissionPerLot * (num(quantityText) as number), 2) : null;
  /** Position value in the quote currency, and the margin it ties up at the entered leverage (crypto). */
  const notionalValue = sizingSpec ? quantityToQuote(sizingSpec, position.quantity, position.entry || sizePrice) : null;
  const marginValue = assetClass === "crypto" ? marginFor(notionalValue, num(form.leverage)) : null;

  /* ------------------------------ Validation ------------------------------ */
  // Live, per field (lib/journal/trade-validation.ts), fed with what the preview's
  // engine already worked out: the resolved position and every calc issue.
  const settlementMismatch = assetClass === "crypto" && !!instrument && instrument.settlementCurrency.toUpperCase() !== accountCurrency.toUpperCase();
  const validated = validateTrade(sized, {
    assetClass,
    instrument: instrument
      ? {
          symbol: instrument.symbol,
          marketType: instrument.marketType,
          pricePrecision: instrument.pricePrecision,
          quantityPrecision: instrument.quantityPrecision,
          minQuantity: instrument.minQuantity,
          quantityUnit: instrument.quantityUnit,
        }
      : null,
    accountCurrency,
    rates: {
      quoteToAccountRate:
        needsForexRate && forexSpec && instrument
          ? {
              from: forexSpec.quoteCurrency,
              to: accountCurrency,
              why: `${instrument.symbol} is priced in ${forexSpec.quoteCurrency}, but this account is in ${accountCurrency} (neither ${forexSpec.baseCurrency} nor ${forexSpec.quoteCurrency}), so its P&L has to be converted.`,
            }
          : null,
      settlementToAccountRate:
        settlementMismatch && instrument
          ? { from: instrument.settlementCurrency, to: accountCurrency, why: `${instrument.symbol} settles in ${instrument.settlementCurrency}, but this account is in ${accountCurrency}, so its P&L has to be converted.` }
          : null,
    },
    position,
    calcIssues: allIssues,
    now,
    sizing: sizingSpec ? { spec: sizingSpec, price: sizePrice, tokens: tokens ?? undefined } : null,
    riskSizing,
  });
  const issues: TradeIssues = { ...validated, ...serverIssues };
  const live = useLiveIssues<TradeIssueKey>(issues);

  /** Applies a suggestion: usually a value for its own field; some act elsewhere (direction, a missing exit fill). */
  const apply = (key: TradeIssueKey) => (value: string) => {
    const action = parseTradeSuggestion(value);
    if (action?.kind === "sizeAmount") return setSize({ sizeUnit: "quote", sizeAmount: action.value });
    if (action?.kind === "riskAmount") return setSize({ sizeUnit: "risk", sizeAmount: action.value });
    if (action?.kind === "baseSize") return setSize({ sizeUnit: "base", quantity: action.quantity });
    if (action?.kind === "setList") {
      if (key === "emotionBefore" || key === "emotionDuring" || key === "emotionAfter") return set(key, joinTags(action.items));
      if (key === "entryModels" || key === "analysisTimeframes" || key === "confluences") return set(key, action.items);
      return;
    }
    // Suggestions for the size are quantities in the instrument's unit (the fills' total, the minimum…).
    if (key === "quantity") return setSize({ sizeUnit: "base", quantity: value });
    if (action?.kind === "direction") return set("direction", action.value);
    if (action?.kind === "status") return set("status", action.value);
    if (action?.kind === "addExitFill") {
      return set("fills", [...form.fills, { side: "exit", executedAt: form.closedAt || "", price: form.exitPrice, quantity: action.quantity, fee: "0", note: "" }]);
    }
    const fill = key.match(/^fill\.(\d+)\.(\w+)$/);
    if (fill) return set("fills", form.fills.map((f, i) => (i === Number(fill[1]) ? { ...f, [fill[2]]: value } : f)));
    const media = key.match(/^media\.(\d+)\.(\w+)$/);
    if (media) return set("media", form.media.map((m, i) => (i === Number(media[1]) ? { ...m, [media[2]]: value } : m)));
    if (key in form) set(key as keyof TradeFormInitial, value as never);
  };
  /** id + red/amber/green state + touch-on-type for an input. */
  const ip = (key: TradeIssueKey) => ({ id: fid(key), ...live.inputProps(key) });
  /** The message slot under a field. */
  const msg = (key: TradeIssueKey) => live.message(key, apply(key));
  const isError = (i: FieldIssue | undefined) => !!i && (i.severity ?? "error") === "error";

  function focusField(field?: string) {
    if (!field) return;
    setOpen((o) => ({ ...o, [sectionOf(field)]: true }));
    requestAnimationFrame(() => {
      const el =
        document.getElementById(fid(field)) ??
        formRef.current?.querySelector<HTMLElement>(`[data-field="${field}"] input, [data-field="${field}"] select, [data-field="${field}"] textarea, [data-field="${field}"] button`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    });
  }

  /* -------------------------------- Submit -------------------------------- */
  function submit() {
    if (saving) return;
    setServerError(null);
    const ok = live.submit();
    // Open every section with something to look at, so the summary's links can reach it.
    const keys = Object.keys(issues) as TradeIssueKey[];
    if (keys.length) setOpen((o) => ({ ...o, ...Object.fromEntries(keys.map((k) => [sectionOf(k), true])) }));
    if (!ok) {
      const errorKeys = keys.filter((k) => isError(issues[k]));
      toast.show(errorKeys.length === 1 ? `${tradeIssueLabel(errorKeys[0])}: ${issues[errorKeys[0]]!.message}` : `${errorKeys.length} entries need fixing before saving.`, "error");
      focusField(errorKeys[0]);
      return;
    }
    const base = {
      accountId: form.accountId,
      phaseId: form.phaseId || null,
      direction: form.direction,
      status: form.status,
      tradeDate: form.tradeDate || null,
      openedAt: form.openedAt,
      closedAt: form.status === "open" ? null : form.closedAt || null,
      // With fills, the server recomputes entry, exit and size from them; a blank field takes the fills' figure.
      entryPrice: num(form.entryPrice) ?? (position.entry || 0),
      exitPrice: form.status === "open" ? null : (num(form.exitPrice) ?? position.exit ?? null),
      stopLoss: num(form.stopLoss) ?? null,
      takeProfit: num(form.takeProfit) ?? null,
      quantity: num(quantityText) ?? (position.quantity || 0),
      // What was typed when the size was entered as money or worked out from a risk; null when it was typed in the instrument's unit.
      sizeInput:
        sizeUnit === "quote" && conversion?.ok && typedAmount !== null
          ? { unit: "quote" as const, amount: typedAmount, currency: quoteCurrency, price: sizePrice ?? position.entry }
          : sizedFromRisk && riskSize?.ok && typedRisk !== null
            ? { unit: "risk" as const, amount: typedRisk, currency: accountCurrency.toUpperCase(), price: sizePrice ?? position.entry }
            : null,
      riskBasis,
      manualRisk: sizedFromRisk ? typedRisk : (num(form.manualRisk) ?? null),
      balanceAtEntry: num(form.balanceAtEntry) ?? null,
      commission: num(form.commission) ?? 0,
      otherCosts: num(form.otherCosts) ?? 0,
      pnlSource: form.pnlSource,
      manualGross: num(form.manualGross) ?? null,
      timeframe: form.timeframe as never,
      marketBias: form.marketBias,
      entryModel: form.entryModels[0] ?? "",
      entryModels: form.entryModels,
      analysisTimeframes: form.analysisTimeframes,
      confluences: form.confluences,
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
        // On its field when the form has one (fills.2.price → that fill's price); otherwise above the form. Always a toast.
        const key = issueKeyForServerField(res.field);
        toast.show(res.error, "error");
        if (key) {
          setServerIssues({ [key]: { message: res.error } });
          focusField(key);
        } else setServerError(res.error);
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
  function setSize(patch: Partial<Pick<TradeFormInitial, "quantity" | "sizeUnit" | "sizeAmount">>) {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    clearServerIssue("quantity");
  }
  /**
   * Typing in the size field. A unit word or sign ("$654.91", "654.91 usd", "0.011 btc") switches the unit to match, and says so;
   * so does a risk ("risk 20", "$20 risk", "20R$").
   */
  function typeSize(text: string) {
    const risk = sizingSpec ? detectRiskSize(text, accountCurrency) : null;
    if (risk) {
      setSizeNote("Read as risk");
      return setSize({ sizeUnit: "risk", sizeAmount: risk.amount });
    }
    const d = tokens && sizingSpec ? detectSizeUnit(text, tokens) : null;
    if (sizeUnit === "risk") {
      // The account currency's signs belong to the risk ("$20"); the instrument's unit or another currency switches.
      const other = d?.unit === "base" || (d?.unit === "quote" && !!d.token && !isMoneyToken(d.token, accountCurrency));
      if (!other) {
        const read = riskAmountText(text, accountCurrency);
        return setSize({ sizeAmount: read.unknown ? text : read.amount });
      }
    }
    if (d?.unit) {
      setSizeNote(`Read as ${d.unit === "quote" ? quoteCurrency : unitLabel} (from “${d.token}”)`);
      return setSize(d.unit === "quote" ? { sizeUnit: "quote", sizeAmount: d.amount } : { sizeUnit: "base", quantity: d.amount });
    }
    setSize(sizeUnit === "quote" ? { sizeAmount: text } : { quantity: text });
  }
  /** The unit switch: the same size, shown in the other unit (or as the risk it carries at the stop). */
  function chooseSizeUnit(unit: SizeUnit) {
    setSizeNote(null);
    if (unit === sizeUnit || !sizingSpec) return;
    if (unit === "base") return setSize({ sizeUnit: "base", quantity: quantityText || form.quantity });
    const q = num(quantityText || form.quantity);
    if (unit === "risk") {
      const fromSize = q !== undefined && riskSizing ? riskAmountFor(riskSizing, q) : null;
      return setSize({ sizeUnit: "risk", sizeAmount: fromSize ?? (form.riskBasis === "manual" ? form.manualRisk : "") });
    }
    setSize({ sizeUnit: "quote", sizeAmount: (q !== undefined && quoteAmountFor(sizingSpec, q, sizePrice)) || "" });
  }
  function chooseAccount(id: string) {
    const next = options.accounts.find((a) => a.id === id);
    const active = next?.phases.find((p) => p.status === "active");
    setForm((f) => ({ ...f, accountId: id, phaseId: active?.id ?? "" }));
    setDirty(true);
    clearServerIssue("accountId");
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
  const sectionHasError = (key: SectionKey) => (Object.keys(live.visible) as TradeIssueKey[]).some((k) => isError(live.visible[k]) && sectionOf(k) === key);
  const newSymbolIssue: FieldIssue | null = newSymbol.trim() && !guessCryptoPair(newSymbol, accountCurrency) ? { message: "Type a pair like ETHUSD or SOL/USDT: the coin, then the currency it's priced in." } : null;
  const entryModelSuggestions = mergeWords(ENTRY_MODEL_SUGGESTIONS, options.vocabulary.entryModels);
  // Saved feelings are comma-joined lists; offer each word once.
  const emotionSuggestions = mergeWords(options.vocabulary.emotions.flatMap(splitTags));
  const priceWord = fillEntry !== null ? "average entry" : "entry";
  const fmtQty = (n: number) => (sizingSpec ? formatPlaces(n, sizingSpec.quantityPrecision) : String(n));
  const money = (n: number) => fmt(n, quoteCurrency);
  /**
   * When a crypto instrument's contract size isn't 1, a "unit" is a fraction of a coin:
   * show the real coin amount so "1.1046" is never read as 1.1 BTC.
   */
  const realCoins = (q: number) =>
    sizingSpec && assetClass === "crypto" && sizingSpec.kind !== "inverse" && sizingSpec.contractSize !== 1 && instrument
      ? ` (each unit is ${formatPlaces(sizingSpec.contractSize, 8).replace(/\.?0+$/, "")} ${instrument.baseAsset}, so = ${formatPlaces(q * sizingSpec.contractSize, 8).replace(/\.?0+$/, "")} ${instrument.baseAsset})`
      : "";
  /** A risk in the account currency, never shown as more than it is: cents are rounded down ("$19.99" for 19.9985). */
  const riskText = (n: number) => {
    const cur = accountCurrency.toUpperCase();
    const text = n !== 0 && Math.abs(n) < 0.01 ? formatPlaces(n, 8) : fmt(Math.floor(round(n * 100, 6)) / 100);
    const sign = { USD: "$", EUR: "€", GBP: "£" }[cur];
    return sign ? `${sign}${text}` : `${text} ${cur}`;
  };
  const stopValue = num(form.stopLoss);
  /** What sizing from risk still needs, in plain words; null when the entry and the stop are both there. */
  const riskNeeds = (() => {
    const hasEntry = !!(sizePrice && sizePrice > 0);
    const hasStop = !!(stopValue && stopValue > 0);
    if (hasEntry && hasStop) return null;
    const what = !hasEntry && !hasStop ? "the entry price and the stop loss" : !hasEntry ? "the entry price" : "a stop loss";
    return `Sizing from risk needs ${what}: the size is the risk divided by what one ${unitLabel.replace(/^(lots|contracts|units)$/, (u) => u.slice(0, -1))} loses between the entry and the stop.`;
  })();
  const riskLine = (): string => {
    if (!riskSizing || !sizingSpec) return `Choose ${assetClass === "forex" ? "a pair" : "an instrument"} to size the position.`;
    if (riskNeeds) return riskNeeds;
    if (!riskSize || !riskSize.ok) {
      switch (riskSize?.reason) {
        case "stopSide":
          return "The size can't be worked out from the risk: the stop is on the wrong side of the entry.";
        case "rate":
          return `The size can't be worked out yet: the loss at the stop is in ${riskSize.from}, and a ${riskSize.from}→${riskSize.to} rate is needed (enter it below).`;
        case "contractSize":
          return "The size can't be worked out: the instrument needs a contract size.";
        case "tooSmall":
          return `Too small to size: the smallest size, ${fmtQty(riskSize.minimum)} ${unitLabel}, risks ${riskSize.minimumRisk !== null ? riskText(riskSize.minimumRisk) : "more"} at this stop.`;
        default:
          return `Type the risk in ${accountCurrency}; the size is worked out from the entry and the stop.`;
      }
    }
    const shownUnit = sizingSpec.contractSize !== 1 && assetClass === "crypto" && sizingSpec.kind !== "inverse" ? "units" : unitLabel;
    const conv = riskSize.conversion ? `, ${riskSize.conversion.from}→${riskSize.conversion.to} ${riskSize.conversion.method === "rate entered with the trade" ? "at the rate entered" : riskSize.conversion.rate === 1 ? "at 1:1" : "at the stop price"}` : "";
    const down = riskSize.rounded && riskText(riskSize.risk) !== riskText(riskSize.typed) ? ` (rounded down from ${riskText(riskSize.typed)})` : "";
    return `= ${fmtQty(riskSize.quantity)} ${shownUnit}${realCoins(riskSize.quantity)} · risk ${riskText(riskSize.risk)} at stop ${fmt(stopValue, "", instrument?.pricePrecision ?? 2)}${conv}${down}`;
  };
  /** The line under the size: the same size in the other unit, always shown. */
  const sizeConversionLine: ReactNode = !sizingSpec
    ? `Choose ${assetClass === "forex" ? "a pair" : "an instrument"} to size the position.`
    : sizedFromRisk
      ? riskLine()
      : sizeUnit === "quote"
      ? conversion?.ok
        ? `= ${fmtQty(conversion.quantity)} ${sizingSpec.contractSize !== 1 && assetClass === "crypto" && sizingSpec.kind !== "inverse" ? "units" : unitLabel}${realCoins(conversion.quantity)}${sizingSpec.kind === "inverse" ? ` at ${fmt(sizingSpec.contractSize, quoteCurrency, 2)} per contract` : ` at ${priceWord} ${fmt(sizePrice, "", instrument?.pricePrecision ?? 2)}`}${
            roundingMatters(conversion)
              ? `. Rounded from ${formatPlaces(conversion.raw, Math.min(12, sizingSpec.quantityPrecision + 4))}: worth ${money(conversion.value)}, ${fmt(Math.abs(conversion.difference), quoteCurrency)} ${conversion.difference < 0 ? "less" : "more"} than typed.`
              : ""
          }`
        : sizingNeedsPrice(sizingSpec.kind) && !(sizePrice && sizePrice > 0)
          ? `Sizing in ${quoteCurrency} needs the entry price first: it converts at the entry price.`
          : `Type the amount in ${quoteCurrency}; it is converted to ${unitLabel} at the ${sizingSpec.kind === "inverse" ? "contract value" : "entry price"}.`
      : num(quantityText) !== undefined && (num(quantityText) as number) > 0
        ? (() => {
            const v = quantityToQuote(sizingSpec, num(quantityText) as number, sizePrice);
            if (v === null) return `Enter the entry price to see this size in ${quoteCurrency}.`;
            return `= ${money(v)}${sizingSpec.kind === "inverse" ? ` at ${fmt(sizingSpec.contractSize, quoteCurrency, 2)} per contract` : ` at ${priceWord} ${fmt(sizePrice, "", instrument?.pricePrecision ?? 2)}`}`;
          })()
        : `In ${unitLabel}, or switch to ${quoteCurrency} to enter the position's value.`;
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
              <F field="accountId" label="Account" htmlFor={fid("accountId")} error={msg("accountId")} hint={account ? `${account.currency} account${account.firmName ? ` · ${account.firmName}` : ""}` : undefined}>
                <Select {...ip("accountId")} value={form.accountId} onChange={(e) => chooseAccount(e.target.value)}>
                  <option value="">Choose an account…</option>
                  {options.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nickname} ({a.currency})
                    </option>
                  ))}
                </Select>
              </F>
              <F field="phaseId" label="Phase" htmlFor={fid("phaseId")} error={msg("phaseId")}>
                <Select {...ip("phaseId")} value={form.phaseId} onChange={(e) => set("phaseId", e.target.value)} disabled={!account}>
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
                htmlFor={fid("instrumentId")}
                error={msg("instrumentId")}
                hint={
                  instrument
                    ? assetClass === "forex"
                      ? `Lot ${instrument.contractSize.toLocaleString("en-US")} ${instrument.baseAsset} · pip ${instrument.pipSize ?? forexSpec?.pipSize}`
                      : `Contract ${instrument.contractSize} · settles in ${instrument.settlementCurrency}`
                    : undefined
                }
              >
                <Select {...ip("instrumentId")} value={form.instrumentId} onChange={(e) => set("instrumentId", e.target.value)}>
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
              <F field="direction" label="Direction" error={msg("direction")}>
                <div id={fid("direction")} className={cx("grid grid-cols-2", isError(live.visible.direction) && "outline outline-1 outline-error")} role="radiogroup" aria-label="Direction" aria-invalid={isError(live.visible.direction) || undefined}>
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
              <F field="status" label="Status" htmlFor={fid("status")} error={msg("status")}>
                <Select {...ip("status")} value={form.status} onChange={(e) => set("status", e.target.value as TradeFormInitial["status"])}>
                  <option value="closed">Closed</option>
                  <option value="open">Open</option>
                  <option value="cancelled">Cancelled</option>
                </Select>
              </F>
              <F field="tradeDate" label="Trade date" htmlFor={fid("tradeDate")} error={msg("tradeDate")} hint="Blank = the open time's date in your journal time zone.">
                <Input {...ip("tradeDate")} type="date" value={form.tradeDate} onChange={(e) => set("tradeDate", e.target.value)} />
              </F>
              <F field="openedAt" label="Opened" htmlFor={fid("openedAt")} error={msg("openedAt")}>
                <DateTimeInput value={form.openedAt} hydrated={hydrated} onChange={(v) => set("openedAt", v)} inputProps={ip("openedAt")} />
              </F>
              {form.status !== "open" ? (
                <F field="closedAt" label="Closed" htmlFor={fid("closedAt")} error={msg("closedAt")}>
                  <DateTimeInput value={form.closedAt} hydrated={hydrated} onChange={(v) => set("closedAt", v)} inputProps={ip("closedAt")} />
                </F>
              ) : null}
            </div>

            {assetClass === "crypto" ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Field label="Not listed? Add a pair" error={newSymbolIssue ? <IssueText issue={newSymbolIssue} /> : null}>
                  <Input
                    aria-invalid={newSymbolIssue ? true : undefined}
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
              <F field="entryPrice" label="Entry price" htmlFor={fid("entryPrice")} error={msg("entryPrice")}>
                <Input {...ip("entryPrice")} inputMode="decimal" step={priceStep} value={form.entryPrice} onChange={(e) => set("entryPrice", e.target.value)} />
              </F>
              {form.status !== "open" ? (
                <F field="exitPrice" label="Exit price" htmlFor={fid("exitPrice")} error={msg("exitPrice")}>
                  <Input {...ip("exitPrice")} inputMode="decimal" value={form.exitPrice} onChange={(e) => set("exitPrice", e.target.value)} />
                </F>
              ) : null}
              <F
                field="quantity"
                label="Position size"
                htmlFor={fid("quantity")}
                error={msg("quantity")}
                aside={sizeNote ? <span className="text-ink-2">{sizeNote}</span> : undefined}
                hint={instrument?.minQuantity ? `Minimum ${instrument.minQuantity} ${unitLabel}.` : undefined}
              >
                <div className="flex gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Input
                      {...ip("quantity")}
                      inputMode="decimal"
                      autoComplete="off"
                      value={sizeUnit === "base" ? form.quantity : form.sizeAmount}
                      onChange={(e) => typeSize(e.target.value)}
                      placeholder={sizeUnit === "quote" ? "e.g. 650" : sizedFromRisk ? "e.g. 20" : undefined}
                      aria-describedby={`${fid("quantity")}-conversion`}
                      className={sizedFromRisk ? "pr-20" : "pr-14"}
                    />
                    <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[0.75rem] text-muted">
                      {sizeUnit === "quote" ? quoteCurrency : sizedFromRisk ? `${accountCurrency} risk` : unitLabel}
                    </span>
                  </div>
                  {sizingSpec ? (
                    <div role="radiogroup" aria-label="Size unit" className="flex shrink-0">
                      {(
                        [
                          ["quote", quoteCurrency],
                          ["base", unitLabel],
                          ["risk", "Risk"],
                        ] as const
                      ).map(([u, label]) => (
                        <button
                          key={u}
                          type="button"
                          role="radio"
                          aria-checked={sizeUnit === u}
                          title={
                            u === "quote"
                              ? `Enter the position's value in ${quoteCurrency}`
                              : u === "risk"
                                ? `Enter the risk in ${accountCurrency}; the size is worked out from the entry and the stop`
                                : `Enter the size in ${unitLabel}`
                          }
                          onClick={() => chooseSizeUnit(u)}
                          className={cx(
                            "h-10 border px-2.5 text-[0.8125rem] font-medium transition-colors [&:not(:last-child)]:border-r-0",
                            sizeUnit === u ? "border-ink bg-ink text-paper" : "border-rule-soft text-ink hover:border-ink",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <p id={`${fid("quantity")}-conversion`} className="font-mono text-[0.75rem] leading-snug text-ink-2 tabular">
                  {sizeConversionLine}
                </p>
                {notionalValue !== null ? (
                  <p className="text-[0.75rem] leading-snug text-muted">
                    Notional {money(notionalValue)}
                    {assetClass === "crypto" ? (marginValue !== null ? ` · margin ${money(marginValue)} at ${num(form.leverage)}×` : " · add the leverage to see the margin") : ""}
                  </p>
                ) : null}
                {assetClass === "forex" ? (
                  <div className="mt-1.5 flex gap-1">
                    {[
                      ["1", "Standard"],
                      ["0.1", "Mini"],
                      ["0.01", "Micro"],
                    ].map(([v, l]) => (
                      <button key={v} type="button" className="label border border-rule-soft px-1.5 py-0.5 hover:border-ink" onClick={() => setSize({ sizeUnit: "base", quantity: v })}>
                        {l} {v}
                      </button>
                    ))}
                  </div>
                ) : null}
              </F>
              <F field="stopLoss" label="Stop loss" htmlFor={fid("stopLoss")} error={msg("stopLoss")}>
                <Input {...ip("stopLoss")} inputMode="decimal" value={form.stopLoss} onChange={(e) => set("stopLoss", e.target.value)} />
              </F>
              <F field="takeProfit" label="Take profit" htmlFor={fid("takeProfit")} error={msg("takeProfit")}>
                <Input {...ip("takeProfit")} inputMode="decimal" value={form.takeProfit} onChange={(e) => set("takeProfit", e.target.value)} />
              </F>
              {assetClass === "crypto" ? (
                <F field="contractSize" label="Contract size override" htmlFor={fid("contractSize")} error={msg("contractSize")} hint={`Instrument default: ${instrument?.contractSize ?? "—"}`}>
                  <Input {...ip("contractSize")} inputMode="decimal" value={form.contractSize} onChange={(e) => set("contractSize", e.target.value)} />
                </F>
              ) : null}
            </div>
            {sizeWarning ? (
              <div className="mt-3">
                <Notice tone="warning">
                  {sizeWarning}{" "}
                  <Link className="underline" href="/instruments">
                    Fix it on the Instruments page
                  </Link>
                  .
                </Notice>
              </div>
            ) : null}

            <SubHead>Risk</SubHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="riskBasis" label="Initial risk from">
                {sizedFromRisk ? (
                  <p className="flex min-h-10 items-center text-sm text-ink-2">
                    {typedRisk !== null ? `The risk typed in the size: ${riskText(typedRisk)}. R is measured against it.` : "The risk typed in the size. R is measured against it."}
                  </p>
                ) : (
                  <Select value={form.riskBasis} onChange={(e) => set("riskBasis", e.target.value as "stop_loss" | "manual")}>
                    <option value="stop_loss">The stop loss</option>
                    <option value="manual">Entered by hand</option>
                  </Select>
                )}
              </F>
              {!sizedFromRisk && form.riskBasis === "manual" ? (
                <F field="manualRisk" label={`Initial risk (${accountCurrency})`} htmlFor={fid("manualRisk")} error={msg("manualRisk")}>
                  <Input {...ip("manualRisk")} inputMode="decimal" value={form.manualRisk} onChange={(e) => set("manualRisk", e.target.value)} />
                </F>
              ) : null}
              <F field="balanceAtEntry" label="Balance at entry" htmlFor={fid("balanceAtEntry")} error={msg("balanceAtEntry")} hint="For risk %. Leave blank if unknown.">
                <Input
                  {...ip("balanceAtEntry")}
                  inputMode="decimal"
                  value={form.balanceAtEntry}
                  onChange={(e) => set("balanceAtEntry", e.target.value)}
                  placeholder={account?.recordedBalance != null ? String(account.recordedBalance) : undefined}
                />
              </F>
              {assetClass === "crypto" ? (
                <>
                  <F field="leverage" label="Leverage (×)" htmlFor={fid("leverage")} error={msg("leverage")} hint="For margin only; never changes size or P&L.">
                    <Input {...ip("leverage")} inputMode="decimal" value={form.leverage} onChange={(e) => set("leverage", e.target.value)} />
                  </F>
                  <F field="liquidationPrice" label="Liquidation price" htmlFor={fid("liquidationPrice")} error={msg("liquidationPrice")} hint="From your platform; never estimated.">
                    <Input {...ip("liquidationPrice")} inputMode="decimal" value={form.liquidationPrice} onChange={(e) => set("liquidationPrice", e.target.value)} />
                  </F>
                </>
              ) : null}
            </div>

            <SubHead>Result & costs</SubHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <F field="pnlSource" label="P&L" htmlFor={fid("pnlSource")}>
                <Select id={fid("pnlSource")} value={form.pnlSource} onChange={(e) => set("pnlSource", e.target.value as TradeFormInitial["pnlSource"])}>
                  <option value="calculated">Calculate from prices</option>
                  <option value="manual_net">Broker&apos;s final P&amp;L (after costs)</option>
                  <option value="manual">Broker&apos;s gross P&amp;L (before costs)</option>
                </Select>
              </F>
              {form.pnlSource !== "calculated" ? (
                <F field="manualGross" label={`${form.pnlSource === "manual_net" ? "Final" : "Gross"} P&L (${accountCurrency})`} htmlFor={fid("manualGross")} error={msg("manualGross")} hint="Exactly as your broker shows it.">
                  <Input {...ip("manualGross")} inputMode="decimal" value={form.manualGross} onChange={(e) => set("manualGross", e.target.value)} />
                </F>
              ) : null}
              {assetClass === "forex" ? (
                <>
                  <F
                    field="commission"
                    label={`Commission (${accountCurrency})`}
                    htmlFor={fid("commission")}
                    error={msg("commission")}
                    hint={[
                      suggestedCommission != null ? `Pair rate × lots = ${suggestedCommission}.` : "A positive cost.",
                      position.fillFees ? `Fill fees of ${fmt(position.fillFees, accountCurrency)} are added on top: ${fmt(forexCommission, accountCurrency)} in total.` : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <div className="flex gap-1.5">
                      <Input {...ip("commission")} inputMode="decimal" value={form.commission} onChange={(e) => set("commission", e.target.value)} />
                      {suggestedCommission != null && form.commission !== String(suggestedCommission) ? (
                        <Button size="sm" variant="ghost" className="h-10" onClick={() => set("commission", String(suggestedCommission))}>
                          Use
                        </Button>
                      ) : null}
                    </div>
                  </F>
                  <F field="swap" label={`Swap (${accountCurrency})`} htmlFor={fid("swap")} error={msg("swap")} hint="Signed: + received, − paid.">
                    <Input {...ip("swap")} inputMode="decimal" value={form.swap} onChange={(e) => set("swap", e.target.value)} />
                  </F>
                </>
              ) : (
                <>
                  <F
                    field="fees"
                    label={`Fees (total, ${accountCurrency})`}
                    htmlFor={fid("fees")}
                    error={msg("fees")}
                    hint={
                      position.fillFees
                        ? `Fill fees of ${fmt(position.fillFees, accountCurrency)} are added on top of what you enter here (blank = the fill fees only): ${fmt(cryptoFees?.total, accountCurrency)} in total.`
                        : estimatedEntryFee != null
                          ? `Blank = estimated from the rates (entry ≈ ${round(estimatedEntryFee, 6)} ${instrument?.settlementCurrency})`
                          : "Blank = estimated from the instrument's rates."
                    }
                  >
                    <Input {...ip("fees")} inputMode="decimal" value={form.fees} onChange={(e) => set("fees", e.target.value)} />
                  </F>
                  <F field="funding" label="Funding" htmlFor={fid("funding")} error={msg("funding")} hint="Signed: + received, − paid.">
                    <Input {...ip("funding")} inputMode="decimal" value={form.funding} onChange={(e) => set("funding", e.target.value)} />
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
                  <F field="makerFees" label="Maker fees (breakdown)" htmlFor={fid("makerFees")} error={msg("makerFees")}>
                    <Input {...ip("makerFees")} inputMode="decimal" value={form.makerFees} onChange={(e) => set("makerFees", e.target.value)} />
                  </F>
                  <F field="takerFees" label="Taker fees (breakdown)" htmlFor={fid("takerFees")} error={msg("takerFees")}>
                    <Input {...ip("takerFees")} inputMode="decimal" value={form.takerFees} onChange={(e) => set("takerFees", e.target.value)} />
                  </F>
                </>
              )}
              <F field="otherCosts" label={`Other costs (${accountCurrency})`} htmlFor={fid("otherCosts")} error={msg("otherCosts")} hint="A positive cost, e.g. a platform fee.">
                <Input {...ip("otherCosts")} inputMode="decimal" value={form.otherCosts} onChange={(e) => set("otherCosts", e.target.value)} />
              </F>
              {needsForexRate && forexSpec ? (
                <F
                  field="quoteToAccountRate"
                  label={`${forexSpec.quoteCurrency} → ${accountCurrency} rate`}
                  htmlFor={fid("quoteToAccountRate")}
                  error={msg("quoteToAccountRate")}
                  hint={`How many ${accountCurrency} one ${forexSpec.quoteCurrency} was worth${form.status === "closed" ? " at the close" : ""}. Needed because the account is in neither ${forexSpec.baseCurrency} nor ${forexSpec.quoteCurrency}; never fetched or guessed.`}
                >
                  <Input {...ip("quoteToAccountRate")} inputMode="decimal" value={form.quoteToAccountRate} onChange={(e) => set("quoteToAccountRate", e.target.value)} />
                </F>
              ) : null}
              {assetClass === "crypto" && instrument && instrument.settlementCurrency.toUpperCase() !== accountCurrency.toUpperCase() ? (
                <F
                  field="settlementToAccountRate"
                  label={`${instrument.settlementCurrency} → ${accountCurrency} rate`}
                  htmlFor={fid("settlementToAccountRate")}
                  error={msg("settlementToAccountRate")}
                  hint={`How many ${accountCurrency} one ${instrument.settlementCurrency} was worth${form.status === "closed" ? " at the close" : ""}. Needed because the trade settles in ${instrument.settlementCurrency}; never fetched or guessed.`}
                >
                  <Input {...ip("settlementToAccountRate")} inputMode="decimal" value={form.settlementToAccountRate} onChange={(e) => set("settlementToAccountRate", e.target.value)} />
                </F>
              ) : null}
            </div>

            <FillsEditor
              fills={form.fills}
              hydrated={hydrated}
              onChange={(fills) => set("fills", fills)}
              currency={accountCurrency}
              error={msg("fills")}
              errorId={fid("fills")}
              cellProps={(i, col) => ip(fillKey(i, col))}
              cellMessage={(i, col) => msg(fillKey(i, col))}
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
              <F field="timeframe" label="Execution timeframe" htmlFor={fid("timeframe")} hint="The chart you entered on.">
                <Select id={fid("timeframe")} value={form.timeframe} onChange={(e) => set("timeframe", e.target.value)}>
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
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <F field="analysisTimeframes" label="Context timeframes" htmlFor={fid("analysisTimeframes")} error={msg("analysisTimeframes")} hint="The higher timeframes you read the context on.">
                <TagInput
                  {...ip("analysisTimeframes")}
                  value={form.analysisTimeframes}
                  onChange={(v) => set("analysisTimeframes", v)}
                  suggestions={TIMEFRAMES}
                  restrict
                  normalize={normalizeTimeframe}
                  maxItems={TAG_LIMITS.analysisTimeframes.maxItems}
                  maxLength={TAG_LIMITS.analysisTimeframes.maxLength}
                  itemLabel="context timeframe"
                  placeholder="4h, 1D…"
                />
              </F>
              <F field="entryModels" label="Entry models" htmlFor={fid("entryModels")} error={msg("entryModels")} hint="Enter or comma to add. Suggestions only; write it your way.">
                <TagInput
                  {...ip("entryModels")}
                  value={form.entryModels}
                  onChange={(v) => set("entryModels", v)}
                  suggestions={entryModelSuggestions}
                  maxItems={TAG_LIMITS.entryModels.maxItems}
                  maxLength={TAG_LIMITS.entryModels.maxLength}
                  itemLabel="entry model"
                  placeholder="OTE, liquidity sweep…"
                />
              </F>
              <F field="confluences" label="Confluences" htmlFor={fid("confluences")} error={msg("confluences")} hint="What lined up at the entry." className="sm:col-span-2">
                <TagInput
                  {...ip("confluences")}
                  value={form.confluences}
                  onChange={(v) => set("confluences", v)}
                  suggestions={CONFLUENCE_SUGGESTIONS}
                  maxItems={TAG_LIMITS.confluences.maxItems}
                  maxLength={TAG_LIMITS.confluences.maxLength}
                  itemLabel="confluence"
                  placeholder="FVG, SMT, HTF level…"
                />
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
              {msg("strategyIds") ? <div id={fid("strategyIds")} className="text-[0.8125rem]">{msg("strategyIds")}</div> : null}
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
              {(["emotionBefore", "emotionDuring", "emotionAfter"] as const).map((k) => {
                const when = k === "emotionBefore" ? "before" : k === "emotionDuring" ? "during" : "after";
                return (
                  <F key={k} field={k} label={`Feelings ${when}`} htmlFor={fid(k)} error={msg(k)}>
                    <TagInput
                      {...ip(k)}
                      value={splitTags(form[k])}
                      onChange={(v) => set(k, joinTags(v))}
                      suggestions={emotionSuggestions}
                      maxItems={TAG_LIMITS.emotion.maxItems}
                      maxLength={TAG_LIMITS.emotion.maxLength}
                      maxJoinedLength={TAG_LIMITS.emotion.maxJoinedLength}
                      itemLabel={`feeling ${when}`}
                      itemsLabel={`feelings ${when}`}
                    />
                  </F>
                );
              })}
              <F field="executionRating" label="Execution (1–5)" error={msg("executionRating")}>
                <Rating id={fid("executionRating")} value={form.executionRating} onChange={(v) => set("executionRating", v)} label="Execution rating" />
              </F>
              <F field="disciplineRating" label="Discipline (1–5)" error={msg("disciplineRating")}>
                <Rating id={fid("disciplineRating")} value={form.disciplineRating} onChange={(v) => set("disciplineRating", v)} label="Discipline rating" />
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
              {msg("mistakeTagIds") ? <div id={fid("mistakeTagIds")} className="text-[0.8125rem]">{msg("mistakeTagIds")}</div> : null}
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
              <F field="mae" label={`Worst point against you, MAE (${accountCurrency})`} htmlFor={fid("mae")} error={msg("mae")} hint="Biggest open loss before closing, e.g. 150.">
                <Input {...ip("mae")} inputMode="decimal" value={form.mae} onChange={(e) => set("mae", e.target.value)} />
              </F>
              <F field="mfe" label={`Best point in your favour, MFE (${accountCurrency})`} htmlFor={fid("mfe")} error={msg("mfe")} hint="Biggest open profit before closing, e.g. 400.">
                <Input {...ip("mfe")} inputMode="decimal" value={form.mfe} onChange={(e) => set("mfe", e.target.value)} />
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
              fieldProps={(i, col: MediaColumn) => ip(mediaKey(i, col))}
              fieldMessage={(i, col: MediaColumn) => msg(mediaKey(i, col))}
            />
            {msg("media") ? <div id={fid("media")} className="mt-2 text-[0.8125rem]">{msg("media")}</div> : null}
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
                <>
                  <PreviewRow label="Notional" value={fmt(cryptoResult?.notional, quoteCurrency)} />
                  <PreviewRow label="Margin used" value={fmt(cryptoResult?.marginUsed, quoteCurrency)} />
                </>
              )}
              <PreviewRow label="Gross P&L" value={signed(result?.gross, accountCurrency)} />
              <PreviewRow label="Net P&L" value={signed(result?.net, accountCurrency)} strong />
              <PreviewRow label="Initial risk" value={fmt(result?.initialRisk, accountCurrency)} />
              {sizedFromRisk ? <PreviewRow label="Risk at stop" value={riskSize?.ok ? riskText(riskSize.risk) : "—"} /> : null}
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
                  // Before anything is typed or a save is tried these are guidance, not errors: neutral, not red.
                  <li
                    key={i.field + i.message}
                    className={cx("text-[0.8125rem]", !live.submitted && !form.entryPrice && !form.quantity ? "text-muted" : blocking.includes(i) ? "text-error" : "text-warning")}
                  >
                    {i.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {!instrument ? <p className="border-t border-rule-soft px-4 py-2 text-[0.8125rem] text-muted">Choose {assetClass === "forex" ? "a pair" : "an instrument"} to see figures.</p> : null}
          </section>

          <div className="flex flex-col gap-2">
            <ErrorSummary
              issues={live.visible}
              labels={Object.fromEntries(Object.keys(live.visible).map((k) => [k, tradeIssueLabel(k)])) as Record<TradeIssueKey, string>}
              fieldId={fid}
            />
            {live.visible.calc ? <div className="text-[0.8125rem]">{msg("calc")}</div> : null}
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
              <Button
                variant="ghost"
                className="text-danger"
                loading={busy}
                onClick={() =>
                  startBusy(async () => {
                    // Moves it to Recently deleted; the trades list shows an Undo bar.
                    const ok = await deleteWithUndo(initial.id!, "this trade");
                    if (!ok) return;
                    setDirty(false);
                    router.push("/trades");
                    router.refresh();
                  })
                }
              >
                Delete trade
              </Button>
            </div>
          ) : null}
        </aside>
      </div>

    </div>
  );
}

/* ------------------------------ Small pieces ------------------------------ */

function FormSection({ title, open, onToggle, flagged, children }: { title: string; open: boolean; onToggle: () => void; flagged?: boolean; children: ReactNode }) {
  const id = useId();
  // Clipped while it opens or closes; once open, overflow shows so a chips field's suggestions aren't cut off.
  const [settled, setSettled] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (!open) setSettled(false);
  }
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setSettled(true), 220);
    return () => clearTimeout(t);
  }, [open]);
  return (
    <section className={cx("border bg-paper", flagged ? "border-error/60" : "border-rule-soft")}>
      <h2>
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={id} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left">
          <span className="label text-ink">
            {title}
            {flagged ? <span className="ml-2 text-error">needs attention</span> : null}
          </span>
          <span aria-hidden className={cx("text-muted transition-transform duration-200", open && "rotate-180")}>
            ▾
          </span>
        </button>
      </h2>
      <div id={id} className={cx("grid transition-[grid-template-rows] duration-200", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className={open && settled ? "overflow-visible" : "overflow-hidden"} inert={!open}>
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

type LiveInputProps = { id?: string; "aria-invalid"?: true; "data-field-state"?: string; onBlur?: () => void; onInput?: () => void };

function DateTimeInput({ value, onChange, hydrated, inputProps }: { value: string; onChange: (iso: string) => void; hydrated: boolean; inputProps?: LiveInputProps }) {
  // Before hydration the browser's time zone is unknown: render an inert placeholder rather than a wrong time.
  if (!hydrated) return <Input id={inputProps?.id} type="datetime-local" disabled value="" readOnly />;
  return (
    <div className="flex min-w-0 gap-1.5">
      <Input {...inputProps} className="min-w-0 flex-1" type="datetime-local" value={isoToLocalInput(value)} onChange={(e) => onChange(localInputToIso(e.target.value))} />
      <Button size="sm" variant="ghost" className="h-10 shrink-0" onClick={() => onChange(new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString())} title="Set to now">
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

function Rating({ id, value, onChange, label }: { id?: string; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div id={id} className="flex gap-1" role="radiogroup" aria-label={label}>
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
  errorId,
  feeNote,
  cellProps,
  cellMessage,
}: {
  fills: FillRow[];
  onChange: (fills: FillRow[]) => void;
  hydrated: boolean;
  currency: string;
  /** The message slot for the fills as a whole (exit quantity ≠ entry quantity…). */
  error?: ReactNode;
  errorId?: string;
  feeNote?: string | null;
  /** Live-validation props (id, state, touch) for one cell's input. */
  cellProps?: (row: number, col: FillColumn) => LiveInputProps;
  /** The message under one cell. */
  cellMessage?: (row: number, col: FillColumn) => ReactNode;
}) {
  function update(i: number, patch: Partial<FillRow>) {
    onChange(fills.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  }
  const cell = (i: number, col: FillColumn) => {
    const m = cellMessage?.(i, col);
    return m ? <div className="mt-1 text-[0.75rem] leading-snug">{m}</div> : null;
  };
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
                <th scope="col" className="label py-1.5">Side</th>
                <th scope="col" className="label py-1.5">Time</th>
                <th scope="col" className="label py-1.5">Price</th>
                <th scope="col" className="label py-1.5">Quantity</th>
                <th scope="col" className="label py-1.5">Fee ({currency})</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {fills.map((f, i) => (
                <tr key={i} className="border-b border-rule-soft align-top">
                  <td className="py-1.5 pr-2">
                    <Select aria-label={`Fill ${i + 1} side`} value={f.side} onChange={(e) => update(i, { side: e.target.value as "entry" | "exit" })}>
                      <option value="entry">Entry</option>
                      <option value="exit">Exit</option>
                    </Select>
                  </td>
                  <td className="py-1.5 pr-2">
                    {hydrated ? (
                      <Input
                        {...cellProps?.(i, "executedAt")}
                        aria-label={`Fill ${i + 1} time`}
                        type="datetime-local"
                        value={isoToLocalInput(f.executedAt)}
                        onChange={(e) => update(i, { executedAt: localInputToIso(e.target.value) })}
                      />
                    ) : (
                      <Input type="datetime-local" disabled readOnly value="" />
                    )}
                    {cell(i, "executedAt")}
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input {...cellProps?.(i, "price")} aria-label={`Fill ${i + 1} price`} inputMode="decimal" value={f.price} onChange={(e) => update(i, { price: e.target.value })} />
                    {cell(i, "price")}
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input {...cellProps?.(i, "quantity")} aria-label={`Fill ${i + 1} quantity`} inputMode="decimal" value={f.quantity} onChange={(e) => update(i, { quantity: e.target.value })} />
                    {cell(i, "quantity")}
                  </td>
                  <td className="py-1.5 pr-2">
                    <Input {...cellProps?.(i, "fee")} aria-label={`Fill ${i + 1} fee`} inputMode="decimal" value={f.fee} onChange={(e) => update(i, { fee: e.target.value })} />
                    {cell(i, "fee")}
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
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted">Scaled in or out? Add each fill and the averages are used.</p>
      )}
      {error ? (
        <div id={errorId} tabIndex={-1} role="alert" className="mt-1 text-[0.8125rem]">
          {error}
        </div>
      ) : null}
    </div>
  );
}
