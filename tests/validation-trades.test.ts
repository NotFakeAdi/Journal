import { describe, expect, it } from "vitest";
import type { CalcIssue } from "@/lib/journal/calc/common";
import { resolvePosition } from "@/lib/journal/calc/fills";
import { checkTradeTimes, cryptoTradeInputSchema, forexTradeInputSchema, sizeInputSchema } from "@/lib/journal/trade-input";
import { sizeTokens, type RiskSizing, type SizingSpec } from "@/lib/journal/calc/sizing";
import { sizeInputText } from "@/components/app/trades/trade-position";
import { tradeDetailToFormInitial } from "@/components/app/trades/trade-form-types";
import {
  checkQuoteSize,
  checkRiskSize,
  checkTagDraft,
  checkTagList,
  joinTags,
  listSuggestion,
  normalizeTimeframe,
  splitTags,
  TAG_LIMITS,
  formatPlaces,
  issueKeyForServerField,
  parseTradeSuggestion,
  parseTypedNumber,
  tradeIssueLabel,
  validateTrade,
  validateTradeFilters,
  type TradeValidationContext,
  type TradeValidationValues,
} from "@/lib/journal/trade-validation";

/* --------------------------------- setup --------------------------------- */

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const NOW = new Date(2026, 2, 20, 18, 0).getTime();

const EURUSD = { symbol: "EURUSD", marketType: "forex", pricePrecision: 5, quantityPrecision: 2, minQuantity: 0.01, quantityUnit: "lots" };
const BTC_SPOT = { symbol: "BTCUSDT", marketType: "spot", pricePrecision: 2, quantityPrecision: 4, minQuantity: null, quantityUnit: "coins" };

function values(patch: Partial<TradeValidationValues> = {}): TradeValidationValues {
  return {
    accountId: "a",
    instrumentId: "i",
    direction: "long",
    status: "closed",
    tradeDate: "",
    openedAt: at(2026, 3, 20, 9, 30),
    closedAt: at(2026, 3, 20, 11, 0),
    entryPrice: "1.085",
    exitPrice: "1.0875",
    stopLoss: "1.083",
    takeProfit: "1.09",
    quantity: "1",
    riskBasis: "stop_loss",
    manualRisk: "",
    balanceAtEntry: "",
    commission: "7",
    otherCosts: "",
    pnlSource: "calculated",
    manualGross: "",
    executionRating: "",
    disciplineRating: "",
    mae: "",
    mfe: "",
    swap: "",
    quoteToAccountRate: "",
    contractSize: "",
    leverage: "",
    liquidationPrice: "",
    fees: "",
    makerFees: "",
    takerFees: "",
    funding: "",
    settlementToAccountRate: "",
    fills: [],
    media: [],
    ...patch,
  };
}

/** The position exactly as the form's preview computes it (calc/fills.ts). */
function positionOf(v: TradeValidationValues, quantityPrecision = 2) {
  return resolvePosition({
    status: v.status,
    entry: Number(v.entryPrice) || 0,
    exit: v.status === "open" ? null : Number(v.exitPrice) || null,
    quantity: Number(v.quantity) || 0,
    fills: v.fills.filter((f) => f.price && f.quantity && f.executedAt).map((f) => ({ side: f.side, price: Number(f.price), quantity: Number(f.quantity), fee: Number(f.fee) || 0 })),
    quantityPrecision,
  });
}

function check(patch: Partial<TradeValidationValues> = {}, ctx: Partial<TradeValidationContext> = {}) {
  const v = values(patch);
  const instrument = ctx.instrument === undefined ? EURUSD : ctx.instrument;
  const position = positionOf(v, instrument?.quantityPrecision);
  return validateTrade(v, { assetClass: "forex", instrument, accountCurrency: "USD", position, calcIssues: position.issues, now: NOW, ...ctx });
}

const fill = (side: "entry" | "exit", price: string, quantity: string, executedAt = at(2026, 3, 20, 10), fee = "0") => ({ side, price, quantity, executedAt, fee });

/* -------------------------------- numbers -------------------------------- */

describe("typed numbers", () => {
  it("accepts plain numbers", () => {
    expect(parseTypedNumber("1.085", { label: "x" })).toEqual({ value: 1.085 });
    expect(parseTypedNumber("-3.5", { label: "x" })).toEqual({ value: -3.5 });
    expect(parseTypedNumber("", { label: "x" })).toBeNull();
  });
  it("suggests the number without currency signs or thousands separators", () => {
    const r = parseTypedNumber("$1,250.50", { label: "x" });
    expect(r && "issue" in r && r.issue.suggestion?.value).toBe("1250.50");
  });
  it("reads a lone comma as a decimal comma in a price and a thousands separator in an amount", () => {
    const price = parseTypedNumber("1,085", { label: "x", kind: "price" });
    expect(price && "issue" in price && price.issue.suggestion?.value).toBe("1.085");
    const amount = parseTypedNumber("1,000", { label: "x" });
    expect(amount && "issue" in amount && amount.issue.suggestion?.value).toBe("1000");
    const decimal = parseTypedNumber("7,5", { label: "x" });
    expect(decimal && "issue" in decimal && decimal.issue.suggestion?.value).toBe("7.5");
  });
  it("names what isn't a number", () => {
    const r = parseTypedNumber("abc", { label: "entry price", example: "1.085" });
    expect(r && "issue" in r && r.issue.message).toMatch(/“abc” isn't a number.*entry price.*1\.085/);
  });
  it("formats to the instrument's places without float noise", () => {
    expect(formatPlaces(1.0850049, 5)).toBe("1.085");
    expect(formatPlaces(0.1 + 0.2, 2)).toBe("0.3");
    expect(formatPlaces(64250, 2)).toBe("64250");
  });
});

/* -------------------------------- a clean trade -------------------------------- */

describe("validateTrade", () => {
  it("finds nothing wrong with a sensible EURUSD long", () => {
    expect(check()).toEqual({});
  });

  it("asks for an account and an instrument", () => {
    const r = check({ accountId: "", instrumentId: "" });
    expect(r.accountId?.message).toMatch(/account/);
    expect(r.instrumentId?.message).toMatch(/pair/);
  });

  /* ------------------------------ prices ------------------------------ */
  describe("prices", () => {
    it("requires an entry price", () => {
      expect(check({ entryPrice: "" }).entryPrice?.message).toMatch(/Enter the entry price/);
    });
    it("needs prices above zero and suggests the positive value", () => {
      const r = check({ entryPrice: "-1.085" });
      expect(r.entryPrice?.message).toMatch(/greater than 0/);
      expect(r.entryPrice?.suggestion?.value).toBe("1.085");
      expect(check({ takeProfit: "0" }).takeProfit?.message).toMatch(/greater than 0/);
    });
    it("rounds to the instrument's price precision", () => {
      const r = check({ entryPrice: "1.0850049" });
      expect(r.entryPrice?.message).toMatch(/EURUSD prices use 5 decimal places/);
      expect(r.entryPrice?.suggestion).toEqual({ label: "Use 1.085", value: "1.085" });
      expect(check({ exitPrice: "1.087512" }).exitPrice?.suggestion?.value).toBe("1.08751");
      expect(check({ stopLoss: "1.0830001" }).stopLoss?.suggestion?.value).toBe("1.083");
    });
    it("suggests a dot for a decimal comma", () => {
      expect(check({ entryPrice: "1,085" }).entryPrice?.suggestion?.value).toBe("1.085");
    });
  });

  /* ------------------------------ stop ------------------------------ */
  describe("stop", () => {
    it("a long's stop above the entry: suggests the mirrored stop", () => {
      const r = check({ stopLoss: "1.087", takeProfit: "" });
      expect(r.stopLoss?.message).toMatch(/A long's stop must be below the entry \(1\.085\)/);
      expect(r.stopLoss?.message).toMatch(/did you mean this as a short/);
      expect(r.stopLoss?.suggestion).toEqual({ label: "Use 1.083", value: "1.083" });
    });
    it("stop and target both on the other side: suggests switching to a short", () => {
      const r = check({ stopLoss: "1.087", takeProfit: "1.08" });
      expect(r.stopLoss?.message).toMatch(/did you mean this as a short\?/);
      expect(r.stopLoss?.suggestion).toEqual({ label: "Make it a short", value: "direction:short" });
      expect(r.takeProfit?.severity).toBe("warning");
    });
    it("a short's stop below the entry", () => {
      const r = check({ direction: "short", exitPrice: "1.083", stopLoss: "1.084", takeProfit: "" });
      expect(r.stopLoss?.message).toMatch(/A short's stop must be above the entry/);
      expect(r.stopLoss?.suggestion?.value).toBe("1.086");
    });
    it("a stop equal to the entry", () => {
      expect(check({ stopLoss: "1.085" }).stopLoss?.message).toMatch(/can't equal the entry/);
    });
    it("never suggests a short on a spot market", () => {
      const r = check(
        { entryPrice: "60000", exitPrice: "61000", stopLoss: "70000", takeProfit: "50000", quantity: "0.1" },
        { assetClass: "crypto", instrument: BTC_SPOT },
      );
      expect(r.stopLoss?.suggestion?.value).toBe("50000");
      expect(r.stopLoss?.message).not.toMatch(/short\?/);
    });
    it("checks against the fills' average entry when there are entry fills", () => {
      const r = check({ entryPrice: "", stopLoss: "1.0855", fills: [fill("entry", "1.086", "1"), fill("exit", "1.088", "1", at(2026, 3, 20, 10, 30))] });
      expect(r.stopLoss).toBeUndefined();
    });
  });

  /* ------------------------------ target ------------------------------ */
  describe("target", () => {
    it("a target on the losing side is a warning with the mirrored value", () => {
      const r = check({ takeProfit: "1.08" });
      expect(r.takeProfit?.severity).toBe("warning");
      expect(r.takeProfit?.message).toMatch(/losing side/);
      expect(r.takeProfit?.suggestion?.value).toBe("1.09");
    });
    it("a target equal to the entry", () => {
      expect(check({ takeProfit: "1.085" }).takeProfit?.message).toMatch(/reward is zero/);
    });
  });

  /* ------------------------------ size ------------------------------ */
  describe("size", () => {
    it("requires a positive lot size", () => {
      expect(check({ quantity: "" }).quantity?.message).toMatch(/Enter the lot size/);
      expect(check({ quantity: "0" }).quantity?.message).toMatch(/greater than 0/);
    });
    it("rounds to the quantity precision", () => {
      const r = check({ quantity: "0.123" });
      expect(r.quantity?.message).toMatch(/2 decimal places/);
      expect(r.quantity?.suggestion?.value).toBe("0.12");
    });
    it("enforces the instrument's minimum", () => {
      const r = check({ quantity: "0.5" }, { instrument: { ...EURUSD, minQuantity: 1 } });
      expect(r.quantity?.message).toMatch(/smallest EURUSD size is 1 lots/);
      expect(r.quantity?.suggestion?.value).toBe("1");
    });
    it("warns when the size differs from the entry fills and suggests their total", () => {
      const r = check({ quantity: "2", fills: [fill("entry", "1.085", "0.5"), fill("entry", "1.086", "0.5"), fill("exit", "1.088", "1", at(2026, 3, 20, 10, 30))] });
      expect(r.quantity?.severity).toBe("warning");
      expect(r.quantity?.suggestion?.value).toBe("1");
    });
    it("a blank size is fine when entry fills set it", () => {
      const r = check({ quantity: "", entryPrice: "", fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "1", at(2026, 3, 20, 10, 30))] });
      expect(r.quantity?.severity).toBe("warning");
      expect(r.entryPrice?.severity).toBe("warning");
      expect(r.entryPrice?.suggestion?.value).toBe("1.085");
    });
  });

  /* ------------------------------ times ------------------------------ */
  describe("times", () => {
    it("requires the open time, and the close time for a closed trade", () => {
      expect(check({ openedAt: "" }).openedAt?.message).toMatch(/when the trade was opened/);
      expect(check({ closedAt: "" }).closedAt?.message).toMatch(/when the trade was closed/);
      expect(check({ status: "open", closedAt: "", exitPrice: "" }).closedAt).toBeUndefined();
    });
    it("close before open: suggests the same clock time on the open day", () => {
      const r = check({ openedAt: at(2026, 3, 20, 9, 30), closedAt: at(2026, 3, 19, 11, 0) });
      expect(r.closedAt?.message).toMatch(/can't be before the open time/);
      expect(r.closedAt?.suggestion?.value).toBe(at(2026, 3, 20, 11, 0));
    });
    it("close equal to open is allowed (a scalp within the minute)", () => {
      expect(check({ closedAt: at(2026, 3, 20, 9, 30) }).closedAt).toBeUndefined();
    });
    it("a future time is a warning; a likely day/month swap is suggested", () => {
      const r = check({ openedAt: at(2026, 12, 3, 9, 0), closedAt: at(2026, 12, 3, 10, 0) });
      expect(r.openedAt?.severity).toBe("warning");
      expect(r.openedAt?.suggestion?.value).toBe(at(2026, 3, 12, 9, 0));
      const later = check({ closedAt: at(2026, 3, 25, 10, 0) });
      expect(later.closedAt?.message).toMatch(/in the future/);
      expect(later.closedAt?.suggestion?.label).toBe("Use now");
    });
    it("skips the future check before the clock is known", () => {
      expect(check({ closedAt: at(2030, 3, 25, 10, 0) }, { now: 0 }).closedAt).toBeUndefined();
    });
    it("a future trade date is a warning", () => {
      expect(check({ tradeDate: "2026-04-01" }).tradeDate?.suggestion?.value).toBe("2026-03-20");
    });
  });

  /* ------------------------------ status ------------------------------ */
  describe("status", () => {
    it("a closed trade needs an exit price…", () => {
      expect(check({ exitPrice: "" }).exitPrice?.message).toMatch(/needs an exit price/);
    });
    it("…or exit fills that add up to the position", () => {
      expect(check({ exitPrice: "", fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "1", at(2026, 3, 20, 10, 30))] }).exitPrice).toBeUndefined();
      const partial = check({ exitPrice: "", fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "0.5", at(2026, 3, 20, 10, 30))] });
      expect(partial.exitPrice?.message).toMatch(/exit fills that add up/);
    });
    it("…or the broker's P&L", () => {
      expect(check({ exitPrice: "", pnlSource: "manual_net", manualGross: "-42.5" }).exitPrice).toBeUndefined();
      expect(check({ exitPrice: "", pnlSource: "manual_net", manualGross: "" }).manualGross?.severity).toBe("warning");
    });
    it("an open or cancelled trade needs no exit", () => {
      expect(check({ status: "open", exitPrice: "", closedAt: "" })).toEqual({});
      expect(check({ status: "cancelled", exitPrice: "" }).exitPrice).toBeUndefined();
    });
    it("a spot short is an error, suggesting a long", () => {
      const r = check({ direction: "short", entryPrice: "60000", exitPrice: "59000", stopLoss: "", takeProfit: "", quantity: "0.1" }, { assetClass: "crypto", instrument: BTC_SPOT });
      expect(r.direction?.message).toMatch(/spot market/);
      expect(r.direction?.suggestion?.value).toBe("long");
    });
  });

  /* ------------------------------ costs ------------------------------ */
  describe("costs", () => {
    it("commission and other costs can't be negative; the positive value is suggested", () => {
      const r = check({ commission: "-7", otherCosts: "-2.5" });
      expect(r.commission?.severity ?? "error").toBe("error");
      expect(r.commission?.suggestion?.value).toBe("7");
      expect(r.otherCosts?.suggestion?.value).toBe("2.5");
    });
    it("swap and funding may be negative", () => {
      expect(check({ swap: "-1.2" }).swap).toBeUndefined();
      expect(check({ funding: "-3.1", entryPrice: "60000", exitPrice: "61000", stopLoss: "", takeProfit: "", quantity: "0.1" }, { assetClass: "crypto", instrument: { ...BTC_SPOT, marketType: "perpetual" } }).funding).toBeUndefined();
    });
    it("a negative crypto fee is a warning (a rebate)", () => {
      const r = check({ makerFees: "-0.4", entryPrice: "60000", exitPrice: "61000", stopLoss: "", takeProfit: "", quantity: "0.1" }, { assetClass: "crypto", instrument: { ...BTC_SPOT, marketType: "perpetual" } });
      expect(r.makerFees?.severity).toBe("warning");
      expect(r.makerFees?.message).toMatch(/rebate/);
    });
    it("a cost that isn't a number", () => {
      expect(check({ commission: "seven" }).commission?.message).toMatch(/isn't a number/);
    });
  });

  /* ------------------------------ rates ------------------------------ */
  describe("currency rate", () => {
    const need = { from: "GBP", to: "USD", why: "EURGBP is priced in GBP, but this account is in USD." };
    const blocking: CalcIssue = { field: "quoteToAccountRate", message: "A GBP→USD rate is needed, or enter the broker's P&L." };
    it("explains why the rate is needed and what to enter", () => {
      const r = check({}, { rates: { quoteToAccountRate: need }, calcIssues: [blocking] });
      expect(r.quoteToAccountRate?.severity ?? "error").toBe("error");
      expect(r.quoteToAccountRate?.message).toMatch(/priced in GBP.*how many USD one GBP was worth when the trade closed.*never fetched or guessed/);
    });
    it("is a warning when it only leaves risk and R empty (open trade)", () => {
      const info: CalcIssue = { field: "quoteToAccountRate", message: "Risk and R stay empty…", severity: "info" };
      const r = check({ status: "open", exitPrice: "", closedAt: "" }, { rates: { quoteToAccountRate: need }, calcIssues: [info] });
      expect(r.quoteToAccountRate?.severity).toBe("warning");
    });
    it("is not required for a cancelled trade", () => {
      expect(check({ status: "cancelled" }, { rates: { quoteToAccountRate: need }, calcIssues: [blocking] }).quoteToAccountRate).toBeUndefined();
    });
    it("a typed rate must be a positive number", () => {
      expect(check({ quoteToAccountRate: "0" }, { rates: { quoteToAccountRate: need } }).quoteToAccountRate?.message).toMatch(/greater than 0/);
    });
  });

  /* ------------------------------ risk, ratings ------------------------------ */
  describe("risk and ratings", () => {
    it("risk and balance can't be negative", () => {
      expect(check({ balanceAtEntry: "-100" }).balanceAtEntry?.suggestion?.value).toBe("100");
      expect(check({ riskBasis: "manual", manualRisk: "-50" }).manualRisk?.message).toMatch(/can't be negative/);
      expect(check({ riskBasis: "manual", manualRisk: "" }).manualRisk?.severity).toBe("warning");
      expect(check({ balanceAtEntry: "0" }).balanceAtEntry).toBeUndefined();
    });
    it("ratings are 1 to 5", () => {
      const r = check({ executionRating: "7", disciplineRating: "0" });
      expect(r.executionRating?.suggestion?.value).toBe("5");
      expect(r.disciplineRating?.suggestion?.value).toBe("1");
      expect(check({ executionRating: "3" }).executionRating).toBeUndefined();
    });
    it("MAE and MFE must be numbers", () => {
      expect(check({ mae: "lots" }).mae?.message).toMatch(/isn't a number/);
      expect(check({ mfe: "$400" }).mfe?.suggestion?.value).toBe("400");
    });
  });

  /* ------------------------------ fills ------------------------------ */
  describe("fills", () => {
    it("an empty row: fill it in or remove it", () => {
      expect(check({ fills: [{ side: "entry", price: "", quantity: "", executedAt: "", fee: "0" }] })["fill.0.price"]?.message).toMatch(/empty/);
    });
    it("each row needs a time, a positive price and quantity", () => {
      const r = check({ fills: [{ side: "entry", price: "-1", quantity: "0", executedAt: "", fee: "x" }] });
      expect(r["fill.0.executedAt"]?.message).toMatch(/when fill 1 happened/);
      expect(r["fill.0.price"]?.message).toMatch(/greater than 0/);
      expect(r["fill.0.quantity"]?.message).toMatch(/greater than 0/);
      expect(r["fill.0.fee"]?.message).toMatch(/isn't a number/);
    });
    it("rounds a fill to the instrument's precision", () => {
      expect(check({ fills: [fill("entry", "1.0850001", "1.001")] })["fill.0.price"]?.suggestion?.value).toBe("1.085");
    });
    it("exit fills short of the entries: shows the difference and offers the missing exit", () => {
      const r = check({ fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "0.6", at(2026, 3, 20, 10, 30))] });
      expect(r.fills?.message).toMatch(/Exit fills total 0\.6 but the position is 1: 0\.4 is still to exit/);
      expect(r.fills?.suggestion).toEqual({ label: "Add an exit fill of 0.4", value: "add-exit:0.4" });
    });
    it("exit fills beyond the entries", () => {
      expect(check({ fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "1.5", at(2026, 3, 20, 10, 30))] }).fills?.message).toMatch(/0\.5 more than the position/);
    });
    it("an open trade whose exits cover everything: suggests closing it", () => {
      const r = check({ status: "open", exitPrice: "", closedAt: "", fills: [fill("entry", "1.085", "1"), fill("exit", "1.088", "1", at(2026, 3, 20, 10, 30))] });
      expect(r.fills?.suggestion?.value).toBe("status:closed");
    });
    it("a fill outside the trade's times is a warning", () => {
      const r = check({ fills: [fill("entry", "1.085", "1", at(2026, 3, 20, 8, 0)), fill("exit", "1.088", "1", at(2026, 3, 20, 12, 0))] });
      expect(r["fill.0.executedAt"]?.message).toMatch(/before the trade's open time/);
      expect(r["fill.1.executedAt"]?.message).toMatch(/after the trade's close time/);
    });
  });

  /* ------------------------------ engine issues ------------------------------ */
  describe("engine issues", () => {
    it("appear on their field: blocking as errors, info as warnings", () => {
      const r = check({}, { calcIssues: [{ field: "fees", message: "Enter a BTC→USD rate…" }, { field: "contractSize", message: "Size note", severity: "info" }] });
      expect(r.fees?.message).toBe("Enter a BTC→USD rate…");
      expect(r.contractSize?.severity).toBe("warning");
    });
    it("never override the field's own, more specific check", () => {
      const r = check({ stopLoss: "1.087", takeProfit: "" }, { calcIssues: [{ field: "stopLoss", message: "A long's stop must be below the entry." }] });
      expect(r.stopLoss?.suggestion?.value).toBe("1.083");
    });
    it("valuation issues don't block a cancelled trade", () => {
      expect(check({ status: "cancelled" }, { calcIssues: [{ field: "fees", message: "rate" }] }).fees).toBeUndefined();
    });
    it("an issue for a field with no input goes to the summary", () => {
      expect(check({}, { calcIssues: [{ field: "somethingElse", message: "x" }] }).calc?.message).toBe("x");
    });
  });

  /* ------------------------------ screenshots ------------------------------ */
  describe("screenshots", () => {
    it("checks the kind and the caption", () => {
      const r = check({ media: [{ kind: "chart", caption: "x".repeat(205) }, { kind: "entry", caption: "   " }] });
      expect(r["media.0.kind"]?.suggestion?.value).toBe("other");
      expect(r["media.0.caption"]?.suggestion?.value).toHaveLength(200);
      expect(r["media.1.caption"]?.severity).toBe("warning");
      expect(check({ media: [{ kind: "entry", caption: "Break of structure" }] })).toEqual({});
    });
  });
});

/* -------------------------------- helpers -------------------------------- */

describe("suggestion actions and server fields", () => {
  it("parses action suggestions", () => {
    expect(parseTradeSuggestion("direction:short")).toEqual({ kind: "direction", value: "short" });
    expect(parseTradeSuggestion("add-exit:0.4")).toEqual({ kind: "addExitFill", quantity: "0.4" });
    expect(parseTradeSuggestion("status:closed")).toEqual({ kind: "status", value: "closed" });
    expect(parseTradeSuggestion("swap-dates")).toEqual({ kind: "swapDates" });
    expect(parseTradeSuggestion("1.083")).toBeNull();
  });
  it("maps a server error's path to the form's input", () => {
    expect(issueKeyForServerField("fills.2.price")).toBe("fill.2.price");
    expect(issueKeyForServerField("fills")).toBe("fills");
    expect(issueKeyForServerField("media.1.caption")).toBe("media.1.caption");
    expect(issueKeyForServerField("stopLoss")).toBe("stopLoss");
    expect(issueKeyForServerField("nothing")).toBeNull();
    expect(issueKeyForServerField(undefined)).toBeNull();
  });
  it("labels row fields for the summary", () => {
    expect(tradeIssueLabel("fill.0.price")).toBe("Fill 1 price");
    expect(tradeIssueLabel("media.2.caption")).toBe("Screenshot 3 caption");
    expect(tradeIssueLabel("stopLoss")).toBe("Stop loss");
  });
});

describe("trade list filters", () => {
  it("an end date before the start: offers to swap", () => {
    const r = validateTradeFilters({ from: "2026-03-20", to: "2026-03-01" }, "2026-03-25");
    expect(r.to?.message).toMatch(/before the start date/);
    expect(r.to?.suggestion?.value).toBe("swap-dates");
  });
  it("a start date in the future is a warning", () => {
    const r = validateTradeFilters({ from: "2026-04-01", to: "" }, "2026-03-25");
    expect(r.from?.severity).toBe("warning");
    expect(r.from?.suggestion?.value).toBe("2026-03-25");
  });
  it("rejects impossible dates and accepts a normal range", () => {
    expect(validateTradeFilters({ from: "2026-02-30", to: "" }, "").from?.message).toMatch(/real date/);
    expect(validateTradeFilters({ from: "2026-03-01", to: "2026-03-20" }, "2026-03-25")).toEqual({});
  });
});

/* ------------------------------ server messages ------------------------------ */

describe("server checks", () => {
  const base = { status: "closed", openedAt: "2026-03-20T09:00:00Z", closedAt: "2026-03-20T10:00:00Z", pnlSource: "calculated" };
  it("accepts exit fills in place of an exit price", () => {
    expect(checkTradeTimes({ ...base, exitPrice: null, fills: [{ side: "entry" }, { side: "exit" }] })).toEqual([]);
    expect(checkTradeTimes({ ...base, exitPrice: null })[0]).toMatchObject({ field: "exitPrice", message: expect.stringMatching(/^Exit price: .*greater than 0/) });
  });
  it("names the field in every message", () => {
    expect(checkTradeTimes({ ...base, exitPrice: 1.1, closedAt: "2026-03-20T08:00:00Z" })[0].message).toMatch(/^Closed: /);
    expect(checkTradeTimes({ ...base, exitPrice: 1.1, openedAt: "nope" })[0].message).toMatch(/^Opened: /);
    expect(checkTradeTimes({ ...base, status: "open", exitPrice: 1.1 })[0].message).toMatch(/^Exit price: /);
  });
  it("schema messages name the field and the expected value", () => {
    const input = {
      accountId: "00000000-0000-4000-8000-000000000000",
      direction: "long",
      openedAt: "2026-03-20T09:00:00Z",
      entryPrice: 0,
      quantity: 1,
    };
    const r = forexTradeInputSchema.safeParse(input);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({ path: ["entryPrice"], message: expect.stringMatching(/entry price must be greater than 0, e\.g\./) });
    const neg = forexTradeInputSchema.safeParse({ ...input, entryPrice: 1.08, commission: -7 });
    expect(neg.error?.issues[0].message).toMatch(/commission can't be negative/);
    const fills = forexTradeInputSchema.safeParse({ ...input, entryPrice: 1.08, fills: [{ side: "exit", executedAt: "2026-03-20T10:00:00Z", price: 0, quantity: 1 }] });
    expect(fills.error?.issues[0]).toMatchObject({ path: ["fills", 0, "price"], message: expect.stringMatching(/fill price must be greater than 0/) });
    const crypto = cryptoTradeInputSchema.safeParse({ ...input, entryPrice: 1, instrumentId: "x" });
    expect(crypto.error?.issues[0].message).toMatch(/Choose the instrument/);
    const rating = forexTradeInputSchema.safeParse({ ...input, entryPrice: 1.08, executionRating: 6 });
    expect(rating.error?.issues[0].message).toMatch(/execution rating must be from 1 to 5/);
  });
});

/* --------------------------- size typed in money --------------------------- */

const BTCUSD = { symbol: "BTCUSD", marketType: "perpetual", pricePrecision: 1, quantityPrecision: 6, minQuantity: null, quantityUnit: "coins" };
const BTC_SIZING: SizingSpec = { kind: "linear", contractSize: 1, quantityPrecision: 6, quoteCurrency: "USD", unitLabel: "BTC" };
const BTC_TOKENS = sizeTokens({ assetClass: "crypto", baseAsset: "BTC", quoteCurrency: "USD", quantityUnit: "coins" });
const sizing = (price: number | null, spec: SizingSpec = BTC_SIZING) => ({ spec, price, tokens: BTC_TOKENS });

describe("size typed in money", () => {
  it("accepts an amount that converts at the entry price", () => {
    expect(checkQuoteSize("654.91", sizing(59288.1))).toBeNull();
    // The unit sign is part of how it was typed, not an error.
    expect(checkQuoteSize("$654.91", sizing(59288.1))).toBeNull();
  });
  it("asks for the amount, or nothing when fills size the trade", () => {
    expect(checkQuoteSize("", sizing(59288.1))?.message).toMatch(/Enter the position size in USD.*switch the unit to BTC/);
    expect(checkQuoteSize("  ", sizing(59288.1), true)).toBeNull();
  });
  it("explains that USD sizing needs the entry price first", () => {
    expect(checkQuoteSize("654.91", sizing(null))?.message).toMatch(/Sizing in USD needs the entry price first/);
    // Inverse contracts don't: their contract size is a USD value.
    expect(checkQuoteSize("1000", sizing(null, { ...BTC_SIZING, kind: "inverse", contractSize: 100, quantityPrecision: 0, unitLabel: "contracts" }))).toBeNull();
  });
  it("cleans separators into the amount, not the quantity", () => {
    const i = checkQuoteSize("1,000", sizing(59288.1));
    expect(i?.suggestion?.value).toBe("size-amount:1000");
    expect(parseTradeSuggestion(i!.suggestion!.value)).toEqual({ kind: "sizeAmount", value: "1000" });
  });
  it("rejects zero and negatives, suggesting the positive amount", () => {
    expect(checkQuoteSize("0", sizing(59288.1))?.message).toMatch(/greater than 0/);
    expect(checkQuoteSize("-650", sizing(59288.1))?.suggestion?.value).toBe("size-amount:650");
  });
  it("names a unit that doesn't fit, and moves a BTC size to the BTC unit", () => {
    expect(checkQuoteSize("650 eur", sizing(59288.1))?.message).toMatch(/“eur” isn't a unit for this instrument/);
    const base = checkQuoteSize("0.011 btc", sizing(59288.1));
    expect(base?.suggestion?.value).toBe("base-size:0.011");
    expect(parseTradeSuggestion("base-size:0.011")).toEqual({ kind: "baseSize", quantity: "0.011" });
  });
  it("says when the amount is below the smallest recordable size", () => {
    // 4 places: 0.50 USD → 0.0000084 BTC rounds to 0; the minimum 0.0001 BTC ≈ 5.93 USD.
    const i = checkQuoteSize("0.50", sizing(59288.1, { ...BTC_SIZING, quantityPrecision: 4 }));
    expect(i?.message).toMatch(/0\.50 USD is less than the smallest size.*0\.0001 BTC, about 5\.93 USD/);
    expect(i?.suggestion?.value).toBe("base-size:0.0001");
  });
  it("warns (amber) when rounding to the precision moves the size by 1 % or more", () => {
    // 2 places: 654.91 ÷ 59,288.1 = 0.01105 → 0.01 BTC = 592.88 USD, 62.03 less (9.5 %).
    const i = checkQuoteSize("654.91", sizing(59288.1, { ...BTC_SIZING, quantityPrecision: 2 }));
    expect(i?.severity).toBe("warning");
    expect(i?.message).toMatch(/becomes 0\.01 BTC, worth 592\.88 USD: 62\.03 less than typed \(9\.5%\)/);
    // 3 places: 0.42 % off: shown under the field, not a warning.
    expect(checkQuoteSize("654.91", sizing(59288.1, { ...BTC_SIZING, quantityPrecision: 3 }))).toBeNull();
  });

  it("validateTrade checks the amount when the size was typed in money", () => {
    const quote = { sizeUnit: "quote" as const, quantity: "", sizeAmount: "654.91" };
    const crypto = { assetClass: "crypto" as const, instrument: BTCUSD };
    // Converted quantity in place: no size issue.
    expect(check({ ...quote, quantity: "0.011046", entryPrice: "59288.1", exitPrice: "59500", stopLoss: "58000", takeProfit: "61000" }, { ...crypto, sizing: sizing(59288.1) }).quantity).toBeUndefined();
    // No entry price yet: the size explains why it can't convert, not "enter the quantity".
    const noPrice = check({ ...quote, entryPrice: "", stopLoss: "", takeProfit: "" }, { ...crypto, sizing: sizing(null) });
    expect(noPrice.quantity?.message).toMatch(/needs the entry price first/);
    // Base unit: the amount is ignored.
    expect(check({ sizeUnit: "base", sizeAmount: "nonsense", quantity: "0.011", entryPrice: "59288.1", exitPrice: "59500", stopLoss: "58000", takeProfit: "61000" }, { ...crypto, sizing: sizing(59288.1) }).quantity).toBeUndefined();
  });

  it("server errors on sizeInput land on the size field; on entryModel on the entry models", () => {
    expect(issueKeyForServerField("sizeInput.amount")).toBe("quantity");
    expect(issueKeyForServerField("entryModel")).toBe("entryModels");
    expect(issueKeyForServerField("entryModels.3")).toBe("entryModels");
    expect(issueKeyForServerField("confluences")).toBe("confluences");
    expect(issueKeyForServerField("emotionAfter")).toBe("emotionAfter");
  });
});

/* ------------------------------ chips fields ------------------------------ */

const ENTRY_RULES = { label: "entry model", plural: "entry models", ...TAG_LIMITS.entryModels };
const TF_RULES = { label: "context timeframe", plural: "context timeframes", ...TAG_LIMITS.analysisTimeframes, allowed: ["1m", "5m", "15m", "1h", "4h", "1D", "1W"], normalize: normalizeTimeframe };
const EMOTION_RULES = { label: "feeling before", plural: "feelings before", ...TAG_LIMITS.emotion };

describe("chips: the list", () => {
  it("accepts a clean list", () => {
    expect(checkTagList(["OTE", "Liquidity sweep"], ENTRY_RULES)).toBeNull();
    expect(checkTagList([], ENTRY_RULES)).toBeNull();
  });
  it("warns about a repeat (any case) and removes it in one click", () => {
    const i = checkTagList(["OTE", "ote", "FVG"], ENTRY_RULES);
    expect(i).toMatchObject({ severity: "warning", message: "“ote” is listed twice." });
    expect(parseTradeSuggestion(i!.suggestion!.value)).toEqual({ kind: "setList", items: ["OTE", "FVG"] });
  });
  it("caps the count and the length of each item", () => {
    const eleven = Array.from({ length: 11 }, (_, n) => `Model ${n + 1}`);
    const many = checkTagList(eleven, ENTRY_RULES);
    expect(many?.message).toBe("Keep at most 10 entry models (there are 11).");
    expect(many?.suggestion?.value).toBe(listSuggestion(eleven.slice(0, 10)));
    const long = checkTagList(["x".repeat(81)], ENTRY_RULES);
    expect(long?.message).toMatch(/has 81 characters; keep each entry model to 80/);
    expect(parseTradeSuggestion(long!.suggestion!.value)).toEqual({ kind: "setList", items: ["x".repeat(80)] });
  });
  it("keeps timeframes to the list, fixing near misses", () => {
    const i = checkTagList(["4H", "daily"], TF_RULES);
    expect(i?.message).toMatch(/“4H”, “daily” aren't on the list/);
    expect(i?.suggestion).toEqual({ label: "Use 4h, 1D", value: listSuggestion(["4h", "1D"]) });
    expect(checkTagList(["4h", "banana"], TF_RULES)?.suggestion).toEqual({ label: "Remove it", value: listSuggestion(["4h"]) });
  });
  it("fits feelings into their one text column (40 characters joined)", () => {
    const i = checkTagList(["Anxious", "Impatient", "Revenge-minded", "Frustrated"], EMOTION_RULES);
    // "Anxious, Impatient, Revenge-minded, Frustrated" = 46 characters.
    expect(i?.message).toMatch(/take 46 characters together.*fit in 40/);
    expect(i?.suggestion?.value).toBe(listSuggestion(["Anxious", "Impatient", "Revenge-minded"]));
  });
  it("validateTrade checks every chips field", () => {
    expect(check({ entryModels: ["OTE", "OTE"] }).entryModels?.severity).toBe("warning");
    expect(check({ analysisTimeframes: ["2h"] }).analysisTimeframes?.message).toMatch(/isn't on the list/);
    expect(check({ confluences: Array.from({ length: 21 }, (_, n) => `C${n}`) }).confluences?.message).toMatch(/at most 20 confluences/);
    expect(check({ emotionDuring: "Calm, calm" }).emotionDuring?.message).toMatch(/listed twice/);
    expect(check({ entryModels: ["OTE"], analysisTimeframes: ["4h", "1D"], confluences: ["FVG"], emotionBefore: "Calm, Focused" })).not.toHaveProperty("entryModels");
    expect(tradeIssueLabel("analysisTimeframes")).toBe("Context timeframes");
  });
});

describe("chips: what's being typed", () => {
  it("adds known words in their usual spelling", () => {
    expect(checkTagDraft(" fvg ", [], { ...ENTRY_RULES, suggestions: ["FVG"] })).toEqual({ value: "FVG" });
    expect(checkTagDraft("My own model", [], ENTRY_RULES)).toEqual({ value: "My own model" });
    expect(checkTagDraft("   ", [], ENTRY_RULES)).toEqual({});
  });
  it("flags a duplicate (any case) as it is typed", () => {
    expect(checkTagDraft("ote", ["OTE"], ENTRY_RULES).issue).toMatchObject({ severity: "warning", message: "“ote” is already added." });
  });
  it("stops at the limit and offers to shorten a long entry", () => {
    expect(checkTagDraft("one more", Array.from({ length: 10 }, (_, n) => `m${n}`), ENTRY_RULES).issue?.message).toMatch(/limit of 10 entry models/);
    const long = checkTagDraft("y".repeat(85), [], ENTRY_RULES).issue;
    expect(long?.message).toMatch(/to 80 characters \(this has 85\)/);
    expect(long?.suggestion).toEqual({ label: "Shorten to 80", value: "y".repeat(80) });
  });
  it("restricted fields: canonical case, a near-miss fix, shown only on adding", () => {
    expect(checkTagDraft("1d", [], TF_RULES)).toEqual({ value: "1D" });
    const near = checkTagDraft("4hr", [], TF_RULES);
    expect(near.onCommit).toBe(true);
    expect(near.issue?.suggestion).toEqual({ label: "Use 4h", value: "4h" });
    expect(checkTagDraft("2h", [], TF_RULES).issue?.message).toMatch(/isn't on the list\. Choose from 1m, 5m/);
  });
  it("feelings: refuses one that would overflow the column", () => {
    expect(checkTagDraft("Revenge-minded", ["Anxious", "Impatient", "Frustrated"], EMOTION_RULES).issue?.message).toMatch(/would take 46 characters together; they fit in 40/);
  });
});

describe("timeframe spelling", () => {
  it.each([
    ["4H", "4h"],
    ["4hr", "4h"],
    ["H4", "4h"],
    ["240", "4h"],
    ["60m", "1h"],
    ["M15", "15m"],
    ["15 min", "15m"],
    ["daily", "1D"],
    ["D", "1D"],
    ["1440m", "1D"],
    ["weekly", "1W"],
    ["1w", "1W"],
  ])("%s → %s", (input, out) => expect(normalizeTimeframe(input)).toBe(out));
  it("returns null when it isn't one of the timeframes", () => {
    expect(normalizeTimeframe("2h")).toBeNull();
    expect(normalizeTimeframe("banana")).toBeNull();
    expect(normalizeTimeframe("")).toBeNull();
  });
});

describe("feelings stored as text", () => {
  it("splits on commas and joins with \", \" so the round trip is stable", () => {
    expect(splitTags("Calm, Focused")).toEqual(["Calm", "Focused"]);
    expect(splitTags("calm,focused ,")).toEqual(["calm", "focused"]);
    expect(splitTags("")).toEqual([]);
    expect(joinTags(["Calm", "Focused"])).toBe("Calm, Focused");
    expect(joinTags(splitTags("Calm, Focused"))).toBe("Calm, Focused");
  });
  it("list suggestions survive the encoding", () => {
    expect(parseTradeSuggestion(listSuggestion(["A, b", "c"]))).toEqual({ kind: "setList", items: ["A, b", "c"] });
    expect(parseTradeSuggestion("list:not json")).toBeNull();
  });
});

/* ----------------------------- size from risk ----------------------------- */

const BTC_RISK: RiskSizing = {
  engine: { assetClass: "crypto", spec: { marketType: "perpetual", contractType: "linear", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "USD", contractSize: 1 } },
  quantityPrecision: 6,
  direction: "long",
  entry: 59_235.47,
  stop: 57_600,
  accountCurrency: "USD",
};
const USDJPY_RISK: RiskSizing = {
  engine: { assetClass: "forex", spec: { baseCurrency: "USD", quoteCurrency: "JPY", contractSize: 100_000, pipSize: 0.01 } },
  quantityPrecision: 2,
  direction: "long",
  entry: 155.2,
  stop: 154.7,
  accountCurrency: "USD",
};

describe("size from risk", () => {
  it("accepts a risk the entry and stop can size, with or without the account currency's sign", () => {
    expect(checkRiskSize("20", BTC_RISK, "BTC")).toBeNull();
    expect(checkRiskSize("$20", BTC_RISK, "BTC")).toBeNull();
    expect(checkRiskSize("risk 20", BTC_RISK, "BTC")).toBeNull();
  });
  it("asks for the risk, or nothing when fills size the trade", () => {
    expect(checkRiskSize("", BTC_RISK, "BTC")?.message).toMatch(/Enter the risk in USD, e\.g\. 20.*switch the unit to BTC/);
    expect(checkRiskSize(" ", BTC_RISK, "BTC", true)).toBeNull();
  });
  it("explains in plain words what's missing", () => {
    expect(checkRiskSize("20", { ...BTC_RISK, stop: null }, "BTC")?.message).toMatch(/Sizing from risk needs a stop loss: the size is the risk divided by the distance from the entry to the stop/);
    expect(checkRiskSize("20", { ...BTC_RISK, entry: null }, "BTC")?.message).toMatch(/needs the entry price/);
    expect(checkRiskSize("20", { ...BTC_RISK, entry: null, stop: null }, "BTC")?.message).toMatch(/needs the entry price and the stop loss.*one BTC loses/);
    expect(checkRiskSize("50", { ...USDJPY_RISK, stop: null }, "lots")?.message).toMatch(/needs a stop loss/);
  });
  it("a stop on the wrong side: only says the size can't be worked out", () => {
    expect(checkRiskSize("20", { ...BTC_RISK, stop: 60_000 }, "BTC")?.message).toMatch(/can't be worked out from the risk while the stop is on the wrong side/);
  });
  it("needs the quote→account rate for a pair in neither account currency", () => {
    const eurgbp: RiskSizing = { ...USDJPY_RISK, engine: { assetClass: "forex", spec: { baseCurrency: "EUR", quoteCurrency: "GBP", contractSize: 100_000, pipSize: 0.0001 } }, entry: 0.85, stop: 0.845 };
    expect(checkRiskSize("50", eurgbp, "lots")?.message).toMatch(/loss at the stop is in GBP, so a GBP→USD rate is needed/);
  });
  it("cleans the number into the risk, and rejects zero, negatives and another currency", () => {
    const i = checkRiskSize("1,000", BTC_RISK, "BTC");
    expect(i?.suggestion?.value).toBe("risk-amount:1000");
    expect(parseTradeSuggestion("risk-amount:1000")).toEqual({ kind: "riskAmount", value: "1000" });
    expect(checkRiskSize("0", BTC_RISK, "BTC")?.message).toMatch(/risk must be greater than 0/);
    expect(checkRiskSize("-20", BTC_RISK, "BTC")?.suggestion?.value).toBe("risk-amount:20");
    expect(checkRiskSize("20 eur", BTC_RISK, "BTC")?.message).toMatch(/“eur” isn't this account's currency: the risk is entered in USD/);
  });
  it("warns (amber) when rounding down costs 1 % of the risk or more", () => {
    // USDJPY: 50 USD → 0.15 lots, risking 48.48 USD at the stop, 1.52 less (3.04 %, shown to 1 place: 3%).
    const i = checkRiskSize("50", USDJPY_RISK, "lots");
    expect(i?.severity).toBe("warning");
    expect(i?.message).toMatch(/a risk of 50\.00 USD becomes 0\.15 lots, risking 48\.48 USD at the stop: 1\.52 less than typed \(3%\)/);
  });
  it("a risk below the smallest size's risk suggests the minimum size", () => {
    const i = checkRiskSize("0.10", { ...BTC_RISK, quantityPrecision: 4 }, "BTC");
    expect(i?.message).toMatch(/less than the smallest size.*0\.0001 BTC risks 0\.16 USD/);
    expect(i?.suggestion?.value).toBe("base-size:0.0001");
  });

  it("validateTrade: sized from risk, the size field carries the risk's problems and the hidden manual risk is not checked", () => {
    const crypto = { assetClass: "crypto" as const, instrument: { ...BTCUSD, pricePrecision: 2 }, sizing: sizing(59_235.47), riskSizing: BTC_RISK };
    const risk = { sizeUnit: "risk" as const, sizeAmount: "20", quantity: "0.012228", riskBasis: "manual" as const, manualRisk: "", entryPrice: "59235.47", exitPrice: "60000", stopLoss: "57600", takeProfit: "61000" };
    const ok = check(risk, crypto);
    expect(ok.quantity).toBeUndefined();
    expect(ok.manualRisk).toBeUndefined();
    // No stop yet: the size explains why, not "enter the quantity".
    const noStop = check({ ...risk, quantity: "", stopLoss: "" }, { ...crypto, riskSizing: { ...BTC_RISK, stop: null } });
    expect(noStop.quantity?.message).toMatch(/needs a stop loss/);
    // Without a riskSizing context the amount isn't checked as a risk.
    expect(check({ ...risk }, { ...crypto, riskSizing: null }).quantity).toBeUndefined();
  });

  it("the server schema accepts a risk sizeInput, and older quote/base ones", () => {
    expect(sizeInputSchema.parse({ unit: "risk", amount: 20, currency: "usd", price: 59_235.47 })).toEqual({ unit: "risk", amount: 20, currency: "USD", price: 59_235.47 });
    expect(sizeInputSchema.parse({ unit: "quote", amount: 654.91, currency: "USD", price: 59_235.47 }).unit).toBe("quote");
    expect(sizeInputSchema.parse({ unit: "base", amount: 0.011, currency: "BTC", price: 59_235.47 }).unit).toBe("base");
    expect(sizeInputSchema.safeParse({ unit: "risk", amount: 0, currency: "USD", price: 1 }).success).toBe(false);
    expect(sizeInputSchema.safeParse({ unit: "lots", amount: 1, currency: "USD", price: 1 }).error?.issues[0].message).toMatch(/or the risk \(e\.g\. 20 USD\)/);
  });

  it("the detail page says how it was sized, and an edit reopens in risk mode", () => {
    const position = { assetClass: "crypto", quantity: 0.012228, entryPrice: 59_235.47, contractSize: 1, quantityUnit: "coins", baseAsset: "BTC", quoteCurrency: "USD", pricePrecision: 2 };
    expect(sizeInputText({ ...position, sizeInput: { unit: "risk", amount: 20, currency: "USD", price: 59_235.47 } })).toBe("Sized from 20.00 USD risk");
    expect(sizeInputText({ ...position, sizeInput: { unit: "risk", amount: 0.0005, currency: "BTC", price: 59_235.47 } })).toBe("Sized from 0.0005 BTC risk");
    const detail = {
      trade: { id: "t", accountId: "a", phaseId: null, instrumentId: "i", direction: "long", status: "open", tradeDate: "2026-03-20", openedAt: new Date("2026-03-20T09:30:00Z"), closedAt: null, entryPrice: 59_235.47, exitPrice: null, stopLoss: 57_600, takeProfit: null, quantity: 0.012228, riskBasis: "manual", initialRisk: 20, balanceAtEntry: null, commission: 0, financing: 0, otherCosts: 0, pnlSource: "calculated", grossPnl: null, netPnl: null, session: null, timeframe: "", marketBias: "", entryModel: "", sizeInput: { unit: "risk", amount: 20, currency: "USD", price: 59_235.47 }, planFollowed: null, followedRules: null, emotionBefore: "", emotionDuring: "", emotionAfter: "", executionRating: null, disciplineRating: null, entryReason: "", exitReason: "", notes: "", lesson: "", privateNotes: "", mae: null, mfe: null },
      forex: null,
      crypto: { leverage: null, liquidationPrice: null, makerFees: null, takerFees: null, fundingFees: 0, settlementToAccountRate: null, contractSize: 1 },
      executions: [],
      media: [],
      strategyIds: [],
      mistakeTagIds: [],
    };
    const form = tradeDetailToFormInitial(detail);
    expect(form).toMatchObject({ sizeUnit: "risk", sizeAmount: "20", riskBasis: "manual", manualRisk: "20", quantity: "0.012228" });
  });
});
