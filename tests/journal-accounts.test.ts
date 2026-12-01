/**
 * Pure unit tests for the prop-firm/account zod schemas: defaults, rejecting
 * bad input, and sanitizePublicFields keeping only the documented keys.
 */
import { describe, expect, it } from "vitest";
import { accountCreateSchema, accountFieldsSchema, phaseDraftSchema, sanitizePublicFields } from "@/lib/journal/account-input";
import { PUBLIC_ACCOUNT_FIELDS } from "@/lib/journal/constants";

function baseAccount(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    nickname: "My FTMO",
    assetClass: "forex",
    accountKind: "evaluation",
    challengeType: "two_step",
    status: "active",
    currency: "USD",
    startingBalance: 100_000,
    visibility: "private",
    ...overrides,
  };
}

describe("accountFieldsSchema", () => {
  it("accepts a minimal valid account and fills in defaults", () => {
    const parsed = accountFieldsSchema.parse(baseAccount());
    expect(parsed.firmId).toBeNull();
    expect(parsed.platform).toBe("");
    expect(parsed.publicFields).toEqual({});
    expect(parsed.timezone).toBe("UTC");
    expect(parsed.dailyResetTime).toBe("00:00");
    expect(parsed.warningThresholdPct).toBe(80);
  });

  it("rejects a blank nickname", () => {
    expect(() => accountFieldsSchema.parse(baseAccount({ nickname: "  " }))).toThrow();
  });

  it("rejects a starting balance of zero or less", () => {
    expect(() => accountFieldsSchema.parse(baseAccount({ startingBalance: 0 }))).toThrow();
    expect(() => accountFieldsSchema.parse(baseAccount({ startingBalance: -5 }))).toThrow();
  });

  it("rejects a currency code that isn't 3 letters", () => {
    expect(() => accountFieldsSchema.parse(baseAccount({ currency: "US" }))).toThrow();
  });

  it("uppercases the currency", () => {
    const parsed = accountFieldsSchema.parse(baseAccount({ currency: "usd" }));
    expect(parsed.currency).toBe("USD");
  });
});

describe("phaseDraftSchema", () => {
  it("accepts a typed-in rule set with defaults for everything unset", () => {
    const parsed = phaseDraftSchema.parse({ name: "Phase 1", kind: "evaluation", rules: {} });
    expect(parsed.ruleTemplateId).toBeNull();
    expect(parsed.rules.allowedInstruments).toEqual([]);
    expect(parsed.rules.custom).toEqual([]);
    expect(parsed.rules.profitTarget).toBeFalsy();
  });

  it("rejects a blank phase name", () => {
    expect(() => phaseDraftSchema.parse({ name: "", kind: "evaluation", rules: {} })).toThrow();
  });

  it("keeps a profit target limit", () => {
    const parsed = phaseDraftSchema.parse({ name: "Phase 1", kind: "evaluation", rules: { profitTarget: { kind: "percent", value: 10 } } });
    expect(parsed.rules.profitTarget).toEqual({ kind: "percent", value: 10 });
  });
});

describe("accountCreateSchema", () => {
  it("requires at least one phase", () => {
    expect(() => accountCreateSchema.parse({ ...baseAccount(), phases: [] })).toThrow();
  });

  it("accepts a full two-step draft", () => {
    const parsed = accountCreateSchema.parse({
      ...baseAccount(),
      phases: [
        { name: "Phase 1", kind: "evaluation", rules: {} },
        { name: "Phase 2", kind: "evaluation", rules: {} },
        { name: "Funded", kind: "funded", rules: {} },
      ],
    });
    expect(parsed.phases).toHaveLength(3);
  });
});

describe("sanitizePublicFields", () => {
  it("drops keys that aren't in the allowed list", () => {
    const out = sanitizePublicFields({ firm: true, nonsense: true, balance: true }, PUBLIC_ACCOUNT_FIELDS);
    expect(out).toEqual({ firm: true, balance: true });
  });

  it("drops false values entirely rather than storing them", () => {
    const out = sanitizePublicFields({ firm: true, size: false }, PUBLIC_ACCOUNT_FIELDS);
    expect(out).toEqual({ firm: true });
  });

  it("returns an empty object for empty input", () => {
    expect(sanitizePublicFields({}, PUBLIC_ACCOUNT_FIELDS)).toEqual({});
  });
});
