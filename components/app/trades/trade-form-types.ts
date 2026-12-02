/**
 * Plain (no "use client") trade-form types and helpers. Kept separate from
 * trade-form.tsx so Server Components (the new/edit pages) can import and
 * call `blankTradeForm` / the conversion helpers directly — a "use client"
 * module's exports become client references when imported from server code,
 * so plain functions meant to run on the server can't live there.
 */

import type { TradeMediaKind, FOREX_SESSIONS } from "@/lib/journal/constants";
import { joinTags, splitTags } from "@/lib/journal/trade-validation";

export { joinTags, splitTags };

/** ICT/SMC confluences offered as suggestions for the confluences chips; anything else can be typed. */
export const CONFLUENCE_SUGGESTIONS = [
  "FVG",
  "Order block",
  "Breaker",
  "Liquidity sweep",
  "MSS",
  "CISD",
  "SMT",
  "OTE",
  "HTF level",
  "Premium/Discount",
  "Session high/low",
  "Previous day high/low",
  "Equal highs/lows",
] as const;

/**
 * How the size was typed (stored with the trade): money in the quote currency,
 * the instrument's unit, or the risk in the account currency ("risk": the size
 * was worked out from the entry and the stop).
 */
export type SizeInput = { unit: "quote" | "base" | "risk"; amount: number; currency: string; price: number };

export type TradeMediaRow = { mediaId: string; kind: TradeMediaKind; caption: string; position: number };
/** `executedAt` (like the form's openedAt/closedAt) is an ISO instant; see isoToLocalInput. */
export type FillRow = { side: "entry" | "exit"; executedAt: string; price: string; quantity: string; fee: string; note: string };

export type TradeFormInitial = {
  id?: string;
  accountId: string;
  phaseId: string;
  direction: "long" | "short";
  status: "open" | "closed" | "cancelled";
  tradeDate: string;
  openedAt: string;
  closedAt: string;
  entryPrice: string;
  exitPrice: string;
  stopLoss: string;
  takeProfit: string;
  /** Always in the instrument's unit (coins, contracts, lots). With sizeUnit "quote" it is derived from sizeAmount. */
  quantity: string;
  /** Which unit the size field shows: "quote" = money (e.g. USD), "base" = the instrument's unit, "risk" = the risk in the account currency. */
  sizeUnit: "quote" | "base" | "risk";
  /** The amount typed in the quote currency (sizeUnit "quote"), or the risk in the account currency (sizeUnit "risk"). */
  sizeAmount: string;
  riskBasis: "stop_loss" | "manual";
  manualRisk: string;
  balanceAtEntry: string;
  commission: string;
  otherCosts: string;
  pnlSource: "calculated" | "manual" | "manual_net";
  manualGross: string;
  timeframe: string;
  marketBias: string;
  /** @deprecated The first of entryModels; kept for older callers. */
  entryModel: string;
  entryModels: string[];
  /** Context timeframes (values from TIMEFRAMES); `timeframe` is the execution timeframe. */
  analysisTimeframes: string[];
  confluences: string[];
  strategyIds: string[];
  planFollowed: "" | "yes" | "no" | "partial";
  followedRules: boolean | null;
  /** Feelings are chips on the form, stored as one text column each: joined with ", ". */
  emotionBefore: string;
  emotionDuring: string;
  emotionAfter: string;
  executionRating: string;
  disciplineRating: string;
  mistakeTagIds: string[];
  thesis: string;
  entryReason: string;
  exitReason: string;
  notes: string;
  lesson: string;
  privateNotes: string;
  mae: string;
  mfe: string;
  media: TradeMediaRow[];
  fills: FillRow[];
  session: "auto" | (typeof FOREX_SESSIONS)[number];
  swap: string;
  quoteToAccountRate: string;
  instrumentId: string;
  contractSize: string;
  leverage: string;
  liquidationPrice: string;
  fees: string;
  makerFees: string;
  takerFees: string;
  entryLiquidity: "maker" | "taker";
  exitLiquidity: "maker" | "taker";
  funding: string;
  settlementToAccountRate: string;
};

export function blankTradeForm(accountId = "", instrumentId = ""): TradeFormInitial {
  return {
    accountId,
    phaseId: "",
    direction: "long",
    status: "closed",
    tradeDate: "",
    openedAt: "",
    closedAt: "",
    entryPrice: "",
    exitPrice: "",
    stopLoss: "",
    takeProfit: "",
    quantity: "",
    sizeUnit: "base",
    sizeAmount: "",
    riskBasis: "stop_loss",
    manualRisk: "",
    balanceAtEntry: "",
    commission: "",
    otherCosts: "",
    pnlSource: "calculated",
    manualGross: "",
    timeframe: "",
    marketBias: "",
    entryModel: "",
    entryModels: [],
    analysisTimeframes: [],
    confluences: [],
    strategyIds: [],
    planFollowed: "",
    followedRules: null,
    emotionBefore: "",
    emotionDuring: "",
    emotionAfter: "",
    executionRating: "",
    disciplineRating: "",
    mistakeTagIds: [],
    thesis: "",
    entryReason: "",
    exitReason: "",
    notes: "",
    lesson: "",
    privateNotes: "",
    mae: "",
    mfe: "",
    media: [],
    fills: [],
    session: "auto",
    swap: "",
    quoteToAccountRate: "",
    instrumentId,
    contractSize: "",
    leverage: "",
    liquidationPrice: "",
    fees: "",
    makerFees: "",
    takerFees: "",
    entryLiquidity: "taker",
    exitLiquidity: "taker",
    funding: "",
    settlementToAccountRate: "",
  };
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
const n2s = (v: number | null | undefined): string => (v === null || v === undefined ? "" : String(v));
/**
 * Times travel as ISO instants (UTC). The form shows them in the browser's own
 * time zone (isoToLocalInput) only after hydration, so a server in another zone
 * can never shift a trade's times on edit.
 */
const dt2s = (v: Date | null | undefined): string => (v ? v.toISOString() : "");

/** ISO instant → the value a `datetime-local` input expects, in this browser's time zone. */
export function isoToLocalInput(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value (browser time zone) → ISO instant, or "" when incomplete. */
export function localInputToIso(local: string): string {
  if (!local) return "";
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
}

/**
 * The commission typed on the form, from the stored total (entered commission +
 * the fills' fees). Never below zero: rows saved before fill fees were counted
 * hold the entered commission only.
 */
export function commissionWithoutFillFees(storedCommission: number, executions: { fee: number | null }[]): number {
  const fillFees = executions.reduce((sum, e) => sum + (e.fee ?? 0), 0);
  if (!fillFees) return storedCommission;
  return Math.max(0, Math.round((storedCommission - fillFees) * 1e8) / 1e8);
}

/** Builds form state from a persisted trade (server/trades.ts `TradeDetail`). Kept loosely typed to avoid importing server-only schema types here. */
export function tradeDetailToFormInitial(detail: {
  trade: Record<string, unknown>;
  forex: Record<string, unknown> | null;
  crypto: Record<string, unknown> | null;
  executions: { side: "entry" | "exit"; executedAt: Date; price: number; quantity: number; fee: number; note: string }[];
  media: { mediaId: string; kind: string; caption: string; position: number }[];
  strategyIds: string[];
  mistakeTagIds: string[];
}): TradeFormInitial {
  const t = detail.trade as {
    id: string;
    accountId: string;
    phaseId: string | null;
    instrumentId: string;
    direction: "long" | "short";
    status: "open" | "closed" | "cancelled";
    tradeDate: string;
    openedAt: Date;
    closedAt: Date | null;
    entryPrice: number;
    exitPrice: number | null;
    stopLoss: number | null;
    takeProfit: number | null;
    quantity: number;
    riskBasis: "stop_loss" | "manual";
    initialRisk: number | null;
    balanceAtEntry: number | null;
    commission: number;
    financing: number;
    otherCosts: number;
    pnlSource: "calculated" | "manual" | "manual_net";
    grossPnl: number | null;
    netPnl: number | null;
    session: string | null;
    timeframe: string;
    marketBias: string;
    entryModel: string;
    entryModels?: string[] | null;
    analysisTimeframes?: string[] | null;
    confluences?: string[] | null;
    sizeInput?: SizeInput | null;
    planFollowed: "yes" | "no" | "partial" | null;
    followedRules: boolean | null;
    emotionBefore: string;
    emotionDuring: string;
    emotionAfter: string;
    executionRating: number | null;
    disciplineRating: number | null;
    thesis?: string;
    entryReason: string;
    exitReason: string;
    notes: string;
    lesson: string;
    privateNotes: string;
    mae: number | null;
    mfe: number | null;
  };
  const base = blankTradeForm(t.accountId);
  const forex = detail.forex as { quoteToAccountRate: number | null } | null;
  const cryptoDetail = detail.crypto as { leverage: number | null; liquidationPrice: number | null; makerFees: number | null; takerFees: number | null; fundingFees: number | null; settlementToAccountRate: number | null; contractSize: number } | null;
  return {
    ...base,
    id: t.id,
    accountId: t.accountId,
    phaseId: t.phaseId ?? "",
    instrumentId: t.instrumentId,
    direction: t.direction,
    status: t.status,
    tradeDate: t.tradeDate,
    openedAt: dt2s(t.openedAt),
    closedAt: dt2s(t.closedAt),
    entryPrice: n2s(t.entryPrice),
    exitPrice: n2s(t.exitPrice),
    stopLoss: n2s(t.stopLoss),
    takeProfit: n2s(t.takeProfit),
    quantity: n2s(t.quantity),
    // A size typed in money (or worked out from a risk) comes back that way, so the switch and the amount are as they were saved.
    sizeUnit: t.sizeInput?.unit === "quote" || t.sizeInput?.unit === "risk" ? t.sizeInput.unit : "base",
    sizeAmount: t.sizeInput?.unit === "quote" || t.sizeInput?.unit === "risk" ? n2s(t.sizeInput.amount) : "",
    riskBasis: t.riskBasis,
    manualRisk: t.riskBasis === "manual" ? n2s(t.initialRisk) : "",
    balanceAtEntry: n2s(t.balanceAtEntry),
    // The stored commission includes the fills' own fees (server/trades.ts); the
    // form's field is the commission entered on top of them, so take them back out.
    commission: n2s(detail.forex ? commissionWithoutFillFees(t.commission, detail.executions) : t.commission),
    otherCosts: n2s(t.otherCosts),
    pnlSource: t.pnlSource,
    manualGross: t.pnlSource === "manual" ? n2s(t.grossPnl) : t.pnlSource === "manual_net" ? n2s(t.netPnl) : "",
    timeframe: t.timeframe,
    marketBias: t.marketBias,
    entryModel: t.entryModel,
    entryModels: stringList(t.entryModels).length ? stringList(t.entryModels) : t.entryModel ? [t.entryModel] : [],
    analysisTimeframes: stringList(t.analysisTimeframes),
    confluences: stringList(t.confluences),
    strategyIds: detail.strategyIds,
    planFollowed: t.planFollowed ?? "",
    followedRules: t.followedRules,
    emotionBefore: t.emotionBefore,
    emotionDuring: t.emotionDuring,
    emotionAfter: t.emotionAfter,
    executionRating: n2s(t.executionRating),
    disciplineRating: n2s(t.disciplineRating),
    mistakeTagIds: detail.mistakeTagIds,
    thesis: t.thesis ?? "",
    entryReason: t.entryReason,
    exitReason: t.exitReason,
    notes: t.notes,
    lesson: t.lesson,
    privateNotes: t.privateNotes,
    mae: n2s(t.mae),
    mfe: n2s(t.mfe),
    media: detail.media.map((m) => ({ mediaId: m.mediaId, kind: m.kind as TradeMediaRow["kind"], caption: m.caption, position: m.position })),
    fills: detail.executions.map((e) => ({ side: e.side, executedAt: dt2s(e.executedAt), price: n2s(e.price), quantity: n2s(e.quantity), fee: n2s(e.fee), note: e.note })),
    session: (t.session as TradeFormInitial["session"]) ?? "auto",
    swap: n2s(t.financing),
    quoteToAccountRate: n2s(forex?.quoteToAccountRate),
    contractSize: cryptoDetail ? n2s(cryptoDetail.contractSize) : "",
    leverage: n2s(cryptoDetail?.leverage),
    liquidationPrice: n2s(cryptoDetail?.liquidationPrice),
    fees: "",
    makerFees: n2s(cryptoDetail?.makerFees),
    takerFees: n2s(cryptoDetail?.takerFees),
    entryLiquidity: "taker",
    exitLiquidity: "taker",
    funding: cryptoDetail ? n2s(cryptoDetail.fundingFees) : "",
    settlementToAccountRate: n2s(cryptoDetail?.settlementToAccountRate),
  };
}
