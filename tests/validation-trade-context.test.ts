/**
 * Trade context fields (entry models, context timeframes, confluences, the
 * size as typed): the zod rules shared by the forms and the server, the
 * legacy single entry model, and the read-only position line.
 */
import { describe, expect, it } from "vitest";
import { cryptoTradeInputSchema, dedupeWords, forexTradeInputSchema, resolveEntryModels } from "@/lib/journal/trade-input";
import { notionalFormula, positionMargin, positionNotional, positionText, sizeInputText } from "@/components/app/trades/trade-position";

const UUID = "00000000-0000-4000-8000-000000000001";
const base = {
  accountId: UUID,
  instrumentId: UUID,
  direction: "long",
  status: "open",
  openedAt: "2026-03-20T09:30:00.000Z",
  entryPrice: 59_235.47,
  quantity: 0.01,
};

function parse(extra: Record<string, unknown>) {
  return cryptoTradeInputSchema.safeParse({ ...base, ...extra });
}
function firstMessage(extra: Record<string, unknown>) {
  const r = parse(extra);
  expect(r.success).toBe(false);
  return r.success ? "" : `${r.error.issues[0].path.join(".")}: ${r.error.issues[0].message}`;
}

describe("entry models and confluences", () => {
  it("default to empty lists, so older callers keep working", () => {
    const r = parse({});
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.entryModels).toEqual([]);
    expect(r.data.analysisTimeframes).toEqual([]);
    expect(r.data.confluences).toEqual([]);
    expect(r.data.sizeInput).toBeNull();
  });

  it("trim, drop blanks and dedupe case-insensitively, keeping the first spelling and the order", () => {
    const r = parse({ entryModels: ["  OTE ", "ote", "", "Liquidity sweep", "OTE", "MSS"], confluences: ["FVG", "fvg", " SMT"] });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.entryModels).toEqual(["OTE", "Liquidity sweep", "MSS"]);
    expect(r.data.confluences).toEqual(["FVG", "SMT"]);
    expect(dedupeWords(["A", "a", " b ", "B"])).toEqual(["A", "b"]);
  });

  it("limit the number of entries after deduping, and name the field", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `Model ${i}`);
    expect(firstMessage({ entryModels: eleven })).toMatch(/entryModels: Add at most 10 entry models/);
    // 11 entries that dedupe to 10 are fine.
    expect(parse({ entryModels: [...eleven.slice(0, 10), "model 0"] }).success).toBe(true);
    const many = Array.from({ length: 21 }, (_, i) => `C${i}`);
    expect(firstMessage({ confluences: many })).toMatch(/confluences: Add at most 20 confluences/);
  });

  it("limit each entry's length", () => {
    expect(firstMessage({ entryModels: ["x".repeat(81)] })).toMatch(/Keep each entry model under 80 characters/);
    expect(parse({ entryModels: ["x".repeat(80)] }).success).toBe(true);
    expect(firstMessage({ confluences: ["y".repeat(61)] })).toMatch(/Keep each confluence under 60 characters/);
    expect(firstMessage({ entryModels: [42] })).toMatch(/Each entry model must be text/);
  });
});

describe("context timeframes", () => {
  it("accept the listed timeframes, deduped, up to 6", () => {
    const r = parse({ analysisTimeframes: ["4h", "1D", "4h"] });
    expect(r.success && r.data.analysisTimeframes).toEqual(["4h", "1D"]);
    expect(firstMessage({ analysisTimeframes: ["2h"] })).toMatch(/Each context timeframe must be one of 1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W/);
    expect(firstMessage({ analysisTimeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "4h"] })).toMatch(/at most 6 context timeframes/);
  });
});

describe("size as typed", () => {
  it("is optional, and normalises the currency ($ → USD)", () => {
    const r = parse({ sizeInput: { unit: "quote", amount: 654.91, currency: "$", price: 59_235.47 } });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.sizeInput).toEqual({ unit: "quote", amount: 654.91, currency: "USD", price: 59_235.47 });
    // quantity stays what was sent: nothing is derived from sizeInput.
    expect(r.data.quantity).toBe(0.01);
    expect(parse({ sizeInput: null }).success).toBe(true);
  });

  it("needs an amount and a price above 0, and a known unit", () => {
    expect(firstMessage({ sizeInput: { unit: "quote", amount: 0, currency: "USD", price: 1 } })).toMatch(/sizeInput.amount: The size as entered must be greater than 0/);
    expect(firstMessage({ sizeInput: { unit: "quote", amount: 10, currency: "USD", price: -1 } })).toMatch(/sizeInput.price: .*greater than 0/);
    expect(firstMessage({ sizeInput: { unit: "lots", amount: 10, currency: "USD", price: 1 } })).toMatch(/sizeInput.unit: Size entered as/);
    expect(firstMessage({ sizeInput: { unit: "base", amount: 1, currency: "bitcoin coin", price: 1 } })).toMatch(/sizeInput.currency: .*such as USD, USDT or BTC/);
  });
});

describe("legacy single entry model", () => {
  it("becomes a one-item list when only entryModel is sent (older forms, CSV import)", () => {
    expect(resolveEntryModels({ entryModel: "Breakout" })).toEqual({ entryModels: ["Breakout"], entryModel: "Breakout" });
    expect(resolveEntryModels({ entryModels: [], entryModel: " Breakout " })).toEqual({ entryModels: ["Breakout"], entryModel: "Breakout" });
  });
  it("follows the list's first entry when a list is sent", () => {
    expect(resolveEntryModels({ entryModels: ["OTE", "MSS"], entryModel: "Breakout" })).toEqual({ entryModels: ["OTE", "MSS"], entryModel: "OTE" });
    expect(resolveEntryModels({ entryModels: [], entryModel: "" })).toEqual({ entryModels: [], entryModel: "" });
  });
  it("still parses entryModel and timeframe on the Forex schema", () => {
    const r = forexTradeInputSchema.safeParse({ ...base, entryModel: "Breakout", timeframe: "15m" });
    expect(r.success && [r.data.entryModel, r.data.timeframe, r.data.entryModels]).toEqual(["Breakout", "15m", []]);
  });
});

describe("feelings as chips", () => {
  it("accept several chips joined with \", \" up to 200 characters, naming the field beyond that", () => {
    const chips = "Calm, Confident, Focused, Patient, Anxious, Impatient";
    const r = parse({ emotionBefore: chips });
    expect(r.success && r.data.emotionBefore).toBe(chips);
    expect(parse({ emotionDuring: "x".repeat(200) }).success).toBe(true);
    expect(firstMessage({ emotionAfter: "x".repeat(201) })).toMatch(/emotionAfter: Keep the feeling after under 200 characters/);
  });
});

describe("position line (read views)", () => {
  const btc = {
    assetClass: "crypto",
    quantity: 0.01,
    entryPrice: 59_235.47,
    contractSize: 1,
    contractType: "linear",
    leverage: 10,
    quantityUnit: "coins",
    baseAsset: "BTC",
    quoteCurrency: "USD",
    pricePrecision: 2,
  };
  it("shows the size in instrument units with the notional at entry", () => {
    expect(positionText(btc)).toBe("0.01 BTC (≈ 592.35 USD at 59,235.47)");
    expect(positionNotional(btc)).toBe(592.35);
    expect(notionalFormula(btc)).toBe("0.01 × 1 × 59,235.47");
  });
  it("margin is notional ÷ leverage, and needs a leverage", () => {
    expect(positionMargin(btc)).toBe(59.24);
    expect(positionMargin({ ...btc, leverage: null })).toBeNull();
  });
  it("shows the size as typed, display only", () => {
    expect(sizeInputText({ ...btc, sizeInput: { unit: "quote", amount: 654.91, currency: "USD", price: 59_235.47 } })).toBe("Entered as 654.91 USD");
    expect(sizeInputText({ ...btc, sizeInput: { unit: "quote", amount: 654.91, currency: "USD", price: 65_491 } })).toBe("Entered as 654.91 USD at 65,491.00");
    expect(sizeInputText(btc)).toBeNull();
  });
  it("a contract size of 0.01 on a coin instrument makes every figure 100× smaller", () => {
    expect(positionNotional({ ...btc, contractSize: 0.01 })).toBe(5.92);
  });
  it("inverse contracts: notional is contracts × contract size", () => {
    expect(positionNotional({ ...btc, quantityUnit: "contracts", contractType: "inverse", contractSize: 100, quantity: 3 })).toBe(300);
    expect(positionText({ ...btc, quantityUnit: "contracts", contractType: "inverse", contractSize: 100, quantity: 3 })).toBe("3 contracts (≈ 300.00 USD at 59,235.47)");
  });
});
