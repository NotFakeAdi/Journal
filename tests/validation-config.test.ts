/**
 * Pure unit tests for lib/journal/config-validation.ts: the live validators
 * for the Forex/crypto instrument dialogs, strategies/setups, mistake tags,
 * and the import wizard's column mapping and sample-row checks.
 */
import { describe, expect, it } from "vitest";
import {
  checkSampleRows,
  fuzzyMatchHeader,
  parseForexSymbol,
  validateCryptoInstrumentForm,
  validateForexPairForm,
  validateImportMapping,
  validateMistakeTagForm,
  validateStrategyForm,
  type CryptoFormValues,
  type ForexFormValues,
} from "@/lib/journal/config-validation";
import { REQUIRED_FIELDS, TARGET_FIELD_LABELS } from "@/lib/journal/import/presets";

function forex(overrides: Partial<ForexFormValues> = {}): ForexFormValues {
  return {
    symbol: "EURUSD",
    baseAsset: "EUR",
    quoteCurrency: "USD",
    contractSize: "100000",
    pipSize: "0.0001",
    tickSize: "",
    pricePrecision: "5",
    quantityPrecision: "2",
    minQuantity: "0.01",
    commissionPerLot: "",
    ...overrides,
  };
}

function crypto(overrides: Partial<CryptoFormValues> = {}): CryptoFormValues {
  return {
    symbol: "BTCUSDT",
    baseAsset: "BTC",
    contractType: "linear",
    settlementCurrency: "USDT",
    contractSize: "1",
    tickSize: "0.5",
    pricePrecision: "2",
    quantityPrecision: "3",
    minQuantity: "0.001",
    makerFeeRate: "0.0002",
    takerFeeRate: "0.0004",
    marginRate: "0.01",
    ...overrides,
  };
}

describe("parseForexSymbol", () => {
  it("accepts a clean 6-letter symbol", () => {
    expect(parseForexSymbol("EURUSD")).toEqual({ symbol: "EURUSD", base: "EUR", quote: "USD" });
  });
  it("cleans separators and case", () => {
    expect(parseForexSymbol("eur/usd")).toEqual({ symbol: "EURUSD", base: "EUR", quote: "USD" });
    expect(parseForexSymbol("EUR-USD")).toEqual({ symbol: "EURUSD", base: "EUR", quote: "USD" });
    expect(parseForexSymbol("eurusd")).toEqual({ symbol: "EURUSD", base: "EUR", quote: "USD" });
  });
  it("rejects anything that isn't 6 letters", () => {
    expect(parseForexSymbol("EURUS")).toBeNull();
    expect(parseForexSymbol("EURUSDX")).toBeNull();
    expect(parseForexSymbol("")).toBeNull();
  });
});

describe("validateForexPairForm", () => {
  it("passes a clean, standard pair", () => {
    expect(validateForexPairForm(forex(), [])).toEqual({});
  });

  it("suggests the clean symbol for free-form input, applied automatically to base/quote by the caller", () => {
    const issues = validateForexPairForm(forex({ symbol: "eur/usd" }), []);
    expect(issues.symbol?.suggestion).toEqual({ label: "Use EURUSD", value: "EURUSD" });
  });

  it("flags base === quote", () => {
    const issues = validateForexPairForm(forex({ symbol: "EUREUR", baseAsset: "EUR", quoteCurrency: "EUR" }), []);
    expect(issues.symbol?.message).toMatch(/differ/);
  });

  it("flags a duplicate symbol", () => {
    const issues = validateForexPairForm(forex(), ["EURUSD", "GBPUSD"]);
    expect(issues.symbol?.message).toMatch(/already configured/);
  });

  it("does not flag a symbol against itself when editing", () => {
    const issues = validateForexPairForm(forex(), ["GBPUSD"]);
    expect(issues.symbol).toBeUndefined();
  });

  it("requires contract size > 0", () => {
    expect(validateForexPairForm(forex({ contractSize: "0" }), []).contractSize?.message).toMatch(/greater than zero/);
    expect(validateForexPairForm(forex({ contractSize: "-5" }), []).contractSize).toBeTruthy();
  });

  it("warns (not errors) on a pip-size mismatch, with the expected value as the fix", () => {
    const issues = validateForexPairForm(forex({ pipSize: "0.01" }), []);
    expect(issues.pipSize?.severity).toBe("warning");
    expect(issues.pipSize?.suggestion).toEqual({ label: "Use 0.0001", value: "0.0001" });
  });

  it("suggests 0.01 for a JPY-quoted pair", () => {
    const issues = validateForexPairForm(forex({ symbol: "GBPJPY", baseAsset: "GBP", quoteCurrency: "JPY", pipSize: "0.0001" }), []);
    expect(issues.pipSize?.severity).toBe("warning");
    expect(issues.pipSize?.suggestion?.value).toBe("0.01");
  });

  it("requires pip size > 0", () => {
    expect(validateForexPairForm(forex({ pipSize: "0" }), []).pipSize?.message).toMatch(/greater than zero/);
  });

  it("requires price precision to be a whole number 0-10", () => {
    expect(validateForexPairForm(forex({ pricePrecision: "5.5" }), []).pricePrecision?.message).toMatch(/whole number/);
    expect(validateForexPairForm(forex({ pricePrecision: "11" }), []).pricePrecision).toBeTruthy();
    expect(validateForexPairForm(forex({ pricePrecision: "-1" }), []).pricePrecision).toBeTruthy();
  });

  it("flags a negative commission", () => {
    expect(validateForexPairForm(forex({ commissionPerLot: "-1" }), []).commissionPerLot?.message).toMatch(/can't be negative/);
  });

  it("allows a zero commission", () => {
    expect(validateForexPairForm(forex({ commissionPerLot: "0" }), []).commissionPerLot).toBeUndefined();
  });
});

describe("validateCryptoInstrumentForm", () => {
  it("passes a clean linear instrument", () => {
    expect(validateCryptoInstrumentForm(crypto())).toEqual({});
  });

  it("requires a symbol", () => {
    expect(validateCryptoInstrumentForm(crypto({ symbol: "" })).symbol?.message).toMatch(/symbol/i);
  });

  it("requires contract size and tick size > 0", () => {
    expect(validateCryptoInstrumentForm(crypto({ contractSize: "0" })).contractSize).toBeTruthy();
    expect(validateCryptoInstrumentForm(crypto({ tickSize: "0" })).tickSize).toBeTruthy();
  });

  it("warns that fee rates are fractions, not percentages, and suggests the fraction", () => {
    const issues = validateCryptoInstrumentForm(crypto({ makerFeeRate: "0.05" }));
    expect(issues.makerFeeRate?.severity).toBe("warning");
    expect(issues.makerFeeRate?.suggestion).toEqual({ label: "Use 0.0005", value: "0.0005" });
    expect(issues.makerFeeRate?.message).toMatch(/fraction/);
  });

  it("does not warn on a normal, small fee rate", () => {
    expect(validateCryptoInstrumentForm(crypto({ takerFeeRate: "0.0006" })).takerFeeRate).toBeUndefined();
  });

  it("does not apply the percent-confusion warning to margin rate", () => {
    expect(validateCryptoInstrumentForm(crypto({ marginRate: "0.05" })).marginRate).toBeUndefined();
  });

  it("requires an inverse contract's settlement currency to equal the base asset, and suggests it", () => {
    const issues = validateCryptoInstrumentForm(crypto({ contractType: "inverse", baseAsset: "BTC", settlementCurrency: "USDT" }));
    expect(issues.settlementCurrency?.suggestion).toEqual({ label: "Use BTC", value: "BTC" });
  });

  it("accepts an inverse contract that already settles in the base asset", () => {
    expect(validateCryptoInstrumentForm(crypto({ contractType: "inverse", baseAsset: "BTC", settlementCurrency: "BTC" })).settlementCurrency).toBeUndefined();
  });
});

describe("validateStrategyForm", () => {
  const existing = [
    { id: "s1", kind: "strategy" as const, name: "Breaker" },
    { id: "s2", kind: "setup" as const, name: "OTE" },
  ];

  it("requires a name", () => {
    expect(validateStrategyForm({ kind: "strategy", name: "", assetClasses: ["forex"], checklistLines: [] }, existing).name?.message).toMatch(/name/i);
  });

  it("flags a duplicate name within the same kind", () => {
    const issues = validateStrategyForm({ kind: "strategy", name: "breaker", assetClasses: ["forex"], checklistLines: [] }, existing);
    expect(issues.name?.message).toMatch(/already exists/);
  });

  it("allows the same name in a different kind", () => {
    const issues = validateStrategyForm({ kind: "setup", name: "Breaker", assetClasses: ["forex"], checklistLines: [] }, existing);
    expect(issues.name).toBeUndefined();
  });

  it("excludes the row being edited from the duplicate check", () => {
    const issues = validateStrategyForm({ kind: "strategy", name: "Breaker", assetClasses: ["forex"], checklistLines: [] }, existing, "s1");
    expect(issues.name).toBeUndefined();
  });

  it("requires at least one asset class", () => {
    expect(validateStrategyForm({ kind: "strategy", name: "New", assetClasses: [], checklistLines: [] }, existing).assetClasses).toBeTruthy();
  });

  it("flags a blank checklist line in the middle but allows a trailing blank line", () => {
    const withGap = validateStrategyForm({ kind: "strategy", name: "New", assetClasses: ["forex"], checklistLines: ["Check A", "", "Check B"] }, existing);
    expect(withGap.checklist).toBeTruthy();
    const trailing = validateStrategyForm({ kind: "strategy", name: "New", assetClasses: ["forex"], checklistLines: ["Check A", "Check B", ""] }, existing);
    expect(trailing.checklist).toBeUndefined();
  });
});

describe("validateMistakeTagForm", () => {
  const existing = [{ id: "m1", name: "FOMO entry" }];

  it("requires a name", () => {
    expect(validateMistakeTagForm({ name: "" }, existing).name?.message).toMatch(/name/i);
  });

  it("flags a duplicate name, case-insensitively", () => {
    expect(validateMistakeTagForm({ name: "fomo entry" }, existing).name?.message).toMatch(/already exists/);
  });

  it("excludes the row being edited", () => {
    expect(validateMistakeTagForm({ name: "FOMO entry" }, existing, "m1").name).toBeUndefined();
  });
});

describe("fuzzyMatchHeader / validateImportMapping", () => {
  it("matches a header that shares the field label's words", () => {
    expect(fuzzyMatchHeader("Open time", ["Open Time (UTC)", "Close Time", "Symbol"])).toBe("Open Time (UTC)");
    expect(fuzzyMatchHeader("Entry price", ["Entry Price", "Price", "Qty"])).toBe("Entry Price");
  });

  it("returns null when nothing matches well enough", () => {
    expect(fuzzyMatchHeader("Open time", ["Foo", "Bar"])).toBeNull();
  });

  it("flags every required field left unmapped, with the best-guess header as the suggestion", () => {
    const headers = ["Type", "Lots", "Open Time (UTC)", "Open Price"];
    const issues = validateImportMapping({}, headers, REQUIRED_FIELDS, TARGET_FIELD_LABELS);
    expect(Object.keys(issues).sort()).toEqual([...REQUIRED_FIELDS].sort());
    expect(issues.openTime?.suggestion?.value).toBe("Open Time (UTC)");
  });

  it("does not flag a field that is already mapped", () => {
    const headers = ["Type", "Lots", "Open Time (UTC)", "Open Price"];
    const issues = validateImportMapping({ direction: "Type", quantity: "Lots", openTime: "Open Time (UTC)", entryPrice: "Open Price" }, headers, REQUIRED_FIELDS, TARGET_FIELD_LABELS);
    expect(issues).toEqual({});
  });
});

describe("checkSampleRows", () => {
  const headers = ["Open Time", "Lots", "Profit"];
  const mapping = { openTime: "Open Time", quantity: "Lots", profit: "Profit" };

  it("reports no issues when every sample row parses", () => {
    const rows = [
      ["2026.01.05 10:00:00", "1.5", "120.50"],
      ["2026.01.06 11:00:00", "0.5", "-20"],
    ];
    expect(checkSampleRows(headers, rows, mapping, "ymd")).toEqual([]);
  });

  it("flags a row whose date doesn't match the chosen format", () => {
    const rows = [["not-a-date", "1.5", "120.50"]];
    const issues = checkSampleRows(headers, rows, mapping, "ymd");
    expect(issues).toEqual([{ row: 1, field: "openTime", message: '"not-a-date" doesn\'t match the chosen date format.' }]);
  });

  it("flags a row whose number doesn't parse", () => {
    const rows = [["2026.01.05 10:00:00", "one and a half", "120.50"]];
    const issues = checkSampleRows(headers, rows, mapping, "ymd");
    expect(issues).toEqual([{ row: 1, field: "quantity", message: '"one and a half" isn\'t a number.' }]);
  });

  it("ignores fully blank rows", () => {
    expect(checkSampleRows(headers, [["", "", ""]], mapping, "ymd")).toEqual([]);
  });
});

describe("crypto instrument: optional fields", () => {
  it("tick size may be left blank (it is optional on the server)", async () => {
    const { validateCryptoInstrumentForm } = await import("@/lib/journal/config-validation");
    const probe = validateCryptoInstrumentForm as unknown as (v: Record<string, unknown>, ...rest: unknown[]) => Record<string, unknown>;
    const issues = probe({
      symbol: "BTCUSD", displayName: "", baseAsset: "BTC", quoteCurrency: "USD", settlementCurrency: "USD",
      marketType: "perpetual", contractType: "linear", contractSize: "1", tickSize: "", pricePrecision: "1",
      quantityPrecision: "6", minQuantity: "", makerFeeRate: "", takerFeeRate: "", marginRate: "", quantityUnit: "coins",
    }, []);
    expect(issues.tickSize).toBeUndefined();
  });
});
