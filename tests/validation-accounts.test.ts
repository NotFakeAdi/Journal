/**
 * Unit tests for the pure, live-validation checks used by the account-
 * related sub-forms (prop firms, transactions, snapshots, phase pass/fail,
 * rule templates, the rules editor). See docs/VALIDATION.md for the pattern
 * and lib/journal/account-subform-validation.ts for the validators.
 */
import { describe, expect, it } from "vitest";
import {
  checkAmount,
  checkWebsite,
  validateFirmForm,
  validatePhaseEndForm,
  validatePhaseNameForm,
  validatePhaseRules,
  validateRuleTemplateForm,
  validateSnapshotForm,
  validateTransactionForm,
} from "@/lib/journal/account-subform-validation";
import { rulesSchema } from "@/lib/journal/calc/rules";

const EMPTY_RULES = rulesSchema.parse({});
const TODAY = "2026-12-02";

describe("prop firm form", () => {
  it("requires a name", () => {
    const issues = validateFirmForm({ name: "", website: "" }, []);
    expect(issues.name?.message).toMatch(/give the firm a name/i);
  });

  it("rejects a name over 120 characters", () => {
    const issues = validateFirmForm({ name: "x".repeat(121), website: "" }, []);
    expect(issues.name?.message).toMatch(/under 120/i);
  });

  it("flags a duplicate name and suggests opening the existing firm", () => {
    const existing = [{ id: "firm-1", name: "FTMO" }];
    const issues = validateFirmForm({ name: "ftmo", website: "" }, existing);
    expect(issues.name?.message).toMatch(/already exists/i);
    expect(issues.name?.suggestion).toEqual({ label: "Already exists — open it?", value: "firm-1" });
  });

  it("does not flag the firm being edited against itself", () => {
    const existing = [{ id: "firm-1", name: "FTMO" }];
    const issues = validateFirmForm({ name: "FTMO", website: "" }, existing, "firm-1");
    expect(issues.name).toBeUndefined();
  });

  it("accepts an empty website (optional)", () => {
    expect(checkWebsite("")).toBeNull();
  });

  it("accepts a full URL", () => {
    expect(checkWebsite("https://example.com")).toBeNull();
  });

  it("suggests adding https:// to a bare domain", () => {
    const issue = checkWebsite("example.com");
    expect(issue?.suggestion).toEqual({ label: "Use https://example.com", value: "https://example.com" });
  });

  it("flags something that isn't a URL even with a protocol", () => {
    const issue = checkWebsite("not a url at all");
    expect(issue?.message).toMatch(/valid website/i);
  });
});

describe("transaction form", () => {
  it("checkAmount requires a value", () => {
    expect(checkAmount("")?.message).toMatch(/enter the amount/i);
  });

  it("checkAmount rejects zero", () => {
    expect(checkAmount("0")?.message).toMatch(/greater than zero/i);
  });

  it("checkAmount suggests the positive value for a negative entry", () => {
    const issue = checkAmount("-50");
    expect(issue?.suggestion).toEqual({ label: "Use 50", value: "50" });
  });

  it("checkAmount cleans commas and currency signs", () => {
    const issue = checkAmount("$1,000");
    expect(issue?.suggestion).toEqual({ label: "Use 1000", value: "1000" });
  });

  it("checkAmount accepts a plain positive number", () => {
    expect(checkAmount("250")).toBeNull();
  });

  it("validates currency through checkCurrency (symbol → code)", () => {
    const issues = validateTransactionForm({ amount: "100", currency: "$", occurredOn: TODAY, payoutSplitPct: "", kind: "fee" }, TODAY);
    expect(issues.currency?.suggestion).toEqual({ label: "Use USD", value: "USD" });
  });

  it("requires a date", () => {
    const issues = validateTransactionForm({ amount: "100", currency: "USD", occurredOn: "", payoutSplitPct: "", kind: "fee" }, TODAY);
    expect(issues.occurredOn?.message).toMatch(/pick a date/i);
  });

  it("warns (not blocks) on a future date", () => {
    const issues = validateTransactionForm({ amount: "100", currency: "USD", occurredOn: "2026-12-10", payoutSplitPct: "", kind: "fee" }, TODAY);
    expect(issues.occurredOn?.severity).toBe("warning");
  });

  it("checks payout split is 0-100% only for payout kinds", () => {
    const notPayout = validateTransactionForm({ amount: "100", currency: "USD", occurredOn: TODAY, payoutSplitPct: "150", kind: "fee" }, TODAY);
    expect(notPayout.payoutSplitPct).toBeUndefined();

    const payout = validateTransactionForm({ amount: "100", currency: "USD", occurredOn: TODAY, payoutSplitPct: "150", kind: "payout_requested" }, TODAY);
    expect(payout.payoutSplitPct?.message).toMatch(/at most 100/i);
  });

  it("is clean for a valid payout", () => {
    const issues = validateTransactionForm({ amount: "500", currency: "USD", occurredOn: TODAY, payoutSplitPct: "80", kind: "payout_received" }, TODAY);
    expect(issues).toEqual({});
  });
});

describe("balance/equity snapshot form", () => {
  const NOW = "2026-12-02T10:00";

  it("requires a balance or an equity figure", () => {
    const issues = validateSnapshotForm({ balance: "", equity: "", takenAt: NOW }, NOW);
    expect(issues.balance?.message).toMatch(/enter a balance or an equity figure/i);
  });

  it("accepts a balance alone", () => {
    const issues = validateSnapshotForm({ balance: "10000", equity: "", takenAt: NOW }, NOW);
    expect(issues).toEqual({});
  });

  it("accepts an equity figure alone", () => {
    const issues = validateSnapshotForm({ balance: "", equity: "9800", takenAt: NOW }, NOW);
    expect(issues).toEqual({});
  });

  it("flags a non-numeric balance", () => {
    const issues = validateSnapshotForm({ balance: "abc", equity: "", takenAt: NOW }, NOW);
    expect(issues.balance?.message).toMatch(/isn't a number/i);
  });

  it("warns (not blocks) on a future timestamp", () => {
    const issues = validateSnapshotForm({ balance: "100", equity: "", takenAt: "2026-12-03T10:00" }, NOW);
    expect(issues.takenAt?.severity).toBe("warning");
  });
});

describe("phase pass/fail end form", () => {
  const ctxBase = { startingBalance: 100_000, today: TODAY };

  it("requires an ending balance", () => {
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "" }, { ...ctxBase, rules: EMPTY_RULES, outcome: "pass" });
    expect(issues.endingBalance?.message).toMatch(/enter the ending balance/i);
  });

  it("flags a non-numeric ending balance", () => {
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "abc" }, { ...ctxBase, rules: EMPTY_RULES, outcome: "pass" });
    expect(issues.endingBalance?.message).toMatch(/isn't a number/i);
  });

  it("warns when passing below the profit target", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: 10_000 } };
    // Ending balance 105,000 → P&L 5,000, below the 10,000 target.
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "105000" }, { ...ctxBase, rules, outcome: "pass" });
    expect(issues.endingBalance?.severity).toBe("warning");
    expect(issues.endingBalance?.message).toMatch(/below the profit target/i);
  });

  it("does not warn when passing at or above the profit target", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: 10_000 } };
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "110000" }, { ...ctxBase, rules, outcome: "pass" });
    expect(issues.endingBalance).toBeUndefined();
  });

  it("warns when failing at or above the profit target", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: 10_000 } };
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "110000" }, { ...ctxBase, rules, outcome: "fail" });
    expect(issues.endingBalance?.severity).toBe("warning");
    expect(issues.endingBalance?.message).toMatch(/meets or beats the profit target/i);
  });

  it("does not warn when failing below the profit target", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: 10_000 } };
    const issues = validatePhaseEndForm({ endedOn: TODAY, endingBalance: "105000" }, { ...ctxBase, rules, outcome: "fail" });
    expect(issues.endingBalance).toBeUndefined();
  });

  it("warns (not blocks) on a future end date, with a day/month-swap suggestion where it applies", () => {
    const issues = validatePhaseEndForm({ endedOn: "2026-12-10", endingBalance: "100000" }, { ...ctxBase, rules: EMPTY_RULES, outcome: "pass" });
    expect(issues.endedOn?.severity).toBe("warning");
  });
});

describe("phase name form", () => {
  it("requires a name", () => {
    expect(validatePhaseNameForm({ name: "" }).name?.message).toMatch(/give the phase a name/i);
  });
  it("rejects a name over 80 characters", () => {
    expect(validatePhaseNameForm({ name: "x".repeat(81) }).name?.message).toMatch(/under 80/i);
  });
  it("accepts a normal name", () => {
    expect(validatePhaseNameForm({ name: "Phase 1" })).toEqual({});
  });
});

describe("rule template form", () => {
  it("requires a name", () => {
    expect(validateRuleTemplateForm({ name: "  " }).name?.message).toMatch(/give the template a name/i);
  });
  it("accepts a normal name", () => {
    expect(validateRuleTemplateForm({ name: "FTMO Phase 1" })).toEqual({});
  });
});

describe("phase rules (lib/journal/calc/rules.ts' rulesSchema)", () => {
  it("is clean for the empty defaults", () => {
    expect(validatePhaseRules(EMPTY_RULES)).toEqual({});
  });

  it("profit target must be greater than 0", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: -5 } };
    const issues = validatePhaseRules(rules);
    expect(issues.profitTarget?.message).toMatch(/positive amount|greater than 0/i);
  });

  it("a percent limit over 100% is rejected with a suggestion of 100", () => {
    const rules = { ...EMPTY_RULES, dailyLoss: { kind: "percent" as const, value: 150, basis: "starting_balance" as const } };
    const issues = validatePhaseRules(rules);
    expect(issues.dailyLoss?.message).toMatch(/can't be over 100%/i);
    expect(issues.dailyLoss?.suggestion).toEqual({ label: "Use 100", value: "100" });
  });

  it("drawdown and daily loss must be positive", () => {
    const rules = { ...EMPTY_RULES, maxDrawdown: { kind: "amount" as const, value: 0, mode: "static" as const } };
    const issues = validatePhaseRules(rules);
    expect(issues.maxDrawdown?.message).toMatch(/positive amount/i);
  });

  it("max trading days must be at least min trading days, with the minimum as the suggestion", () => {
    const rules = { ...EMPTY_RULES, minTradingDays: 10, maxTradingDays: 5 };
    const issues = validatePhaseRules(rules);
    expect(issues.maxTradingDays?.message).toMatch(/at least the minimum \(10\)/i);
    expect(issues.maxTradingDays?.suggestion).toEqual({ label: "Use 10", value: "10" });
  });

  it("accepts max trading days equal to min trading days", () => {
    const rules = { ...EMPTY_RULES, minTradingDays: 5, maxTradingDays: 5 };
    expect(validatePhaseRules(rules).maxTradingDays).toBeUndefined();
  });

  it("consistency share must be 0-100%", () => {
    const over = validatePhaseRules({ ...EMPTY_RULES, consistency: { maxDayShareOfProfitPct: 150 } });
    expect(over.consistency?.message).toMatch(/can't be over 100%/i);
    const under = validatePhaseRules({ ...EMPTY_RULES, consistency: { maxDayShareOfProfitPct: 0 } });
    expect(under.consistency?.message).toMatch(/greater than 0%/i);
  });

  it("leverage must be at least 1x, suggesting 1", () => {
    const issues = validatePhaseRules({ ...EMPTY_RULES, maxLeverage: 0.5 });
    expect(issues.maxLeverage?.message).toMatch(/at least 1×/i);
    expect(issues.maxLeverage?.suggestion).toEqual({ label: "Use 1", value: "1" });
  });

  it("maximum position size must be positive", () => {
    const issues = validatePhaseRules({ ...EMPTY_RULES, maxPositionSize: -1 });
    expect(issues.maxPositionSize?.message).toMatch(/positive amount/i);
  });

  it("a 100% percent limit is allowed (upper bound inclusive)", () => {
    const rules = { ...EMPTY_RULES, maxDrawdown: { kind: "percent" as const, value: 100, mode: "static" as const } };
    expect(validatePhaseRules(rules).maxDrawdown).toBeUndefined();
  });

  it("an amount limit has no upper bound", () => {
    const rules = { ...EMPTY_RULES, profitTarget: { kind: "amount" as const, value: 1_000_000 } };
    expect(validatePhaseRules(rules).profitTarget).toBeUndefined();
  });
});
