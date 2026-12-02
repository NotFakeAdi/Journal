/**
 * Pure validators for the Settings, Access and Sharing forms
 * (lib/journal/settings-validation.ts). See docs/VALIDATION.md.
 */
import { describe, expect, it } from "vitest";
import { journalSettingsSchema } from "@/lib/journal/settings-schema";
import {
  ACCESS_CODE_MIN_LENGTH,
  codeStrengthHint,
  validateChangeCodeForm,
  validateFxRateForm,
  validateSettingsForm,
  validateShareCreateForm,
  type FxRateFormValues,
  type ShareFormValues,
} from "@/lib/journal/settings-validation";

const TODAY = "2026-12-02";

const baseSettings = journalSettingsSchema.parse({});

describe("journal settings form validation", () => {
  it("accepts the defaults", () => {
    expect(validateSettingsForm(baseSettings)).toEqual({});
  });

  it("flags a bad currency and an unknown time zone with a suggestion", () => {
    const issues = validateSettingsForm({ ...baseSettings, reportingCurrency: "$", timeZone: "UTC+5.30" });
    expect(issues.reportingCurrency?.suggestion?.value).toBe("USD");
    expect(issues.timeZone?.suggestion?.value).toBe("Asia/Kolkata");
  });

  it("breakeven R: negative and above 1 are errors, above 0.25 is a warning", () => {
    expect(validateSettingsForm({ ...baseSettings, breakevenR: -0.1 }).breakevenR?.severity).toBeUndefined();
    expect(validateSettingsForm({ ...baseSettings, breakevenR: -0.1 }).breakevenR?.message).toMatch(/negative/);
    expect(validateSettingsForm({ ...baseSettings, breakevenR: 1.5 }).breakevenR?.message).toMatch(/1 or less/);
    const warn = validateSettingsForm({ ...baseSettings, breakevenR: 0.3 }).breakevenR;
    expect(warn?.severity).toBe("warning");
    expect(warn?.suggestion?.value).toBe("0.25");
    expect(validateSettingsForm({ ...baseSettings, breakevenR: 0.25 }).breakevenR).toBeUndefined();
  });

  it("breakeven amount can't be negative", () => {
    expect(validateSettingsForm({ ...baseSettings, breakevenAmount: -5 }).breakevenAmount?.message).toMatch(/negative/);
    expect(validateSettingsForm({ ...baseSettings, breakevenAmount: 0 }).breakevenAmount).toBeUndefined();
  });

  it("session windows: bad HH:MM and start === end are both flagged", () => {
    const badFormat = validateSettingsForm({
      ...baseSettings,
      sessions: { ...baseSettings.sessions, asia: { ...baseSettings.sessions.asia, start: "9am" } },
    });
    expect(badFormat["session:asia:start"]?.message).toMatch(/24-hour time/);

    const sameTime = validateSettingsForm({
      ...baseSettings,
      sessions: { ...baseSettings.sessions, london: { ...baseSettings.sessions.london, start: "09:00", end: "09:00" } },
    });
    expect(sameTime["session:london:end"]?.message).toMatch(/can't be the same time/);
    expect(sameTime["session:london:start"]).toBeUndefined();
  });

  it("server schema accepts the same shorthand and gives the same suggestion", () => {
    const ok = journalSettingsSchema.safeParse({ reportingCurrency: "$", timeZone: "Asia/Kolkata" });
    expect(ok.success && ok.data.reportingCurrency).toBe("USD");
    const bad = journalSettingsSchema.safeParse({ timeZone: "UTC+5.30" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toContain("Asia/Kolkata");
  });
});

describe("FX rate form validation", () => {
  const base: FxRateFormValues = { fromCurrency: "EUR", toCurrency: "USD", rate: "1.08", asOf: TODAY };

  it("accepts a clean rate", () => {
    expect(validateFxRateForm(base, TODAY)).toEqual({});
  });

  it("requires two different, valid currencies", () => {
    expect(validateFxRateForm({ ...base, fromCurrency: "" }, TODAY).fromCurrency?.message).toMatch(/currency/i);
    expect(validateFxRateForm({ ...base, toCurrency: "EUR" }, TODAY).toCurrency?.message).toBe("Pick two different currencies.");
  });

  it("the rate must be a positive number", () => {
    expect(validateFxRateForm({ ...base, rate: "0" }, TODAY).rate?.message).toMatch(/greater than zero/);
    expect(validateFxRateForm({ ...base, rate: "-1" }, TODAY).rate?.message).toBeTruthy();
    expect(validateFxRateForm({ ...base, rate: "abc" }, TODAY).rate?.message).toMatch(/number/);
  });

  it("flags an inverted EURUSD rate and suggests 1/rate", () => {
    const issue = validateFxRateForm({ ...base, rate: "0.92" }, TODAY).rate;
    expect(issue?.severity).toBe("warning");
    expect(Number(issue?.suggestion?.value)).toBeCloseTo(1 / 0.92, 4);
  });

  it("does not flag a normal rate within everyday market drift", () => {
    expect(validateFxRateForm({ ...base, rate: "1.15" }, TODAY).rate).toBeUndefined();
  });

  it("never warns for a pair it has no reference for", () => {
    expect(validateFxRateForm({ fromCurrency: "ABC", toCurrency: "XYZ", rate: "0.0001", asOf: TODAY }, TODAY).rate).toBeUndefined();
  });

  it("the date must be real; a future date is a warning with today's date suggested", () => {
    expect(validateFxRateForm({ ...base, asOf: "2026-02-30" }, TODAY).asOf?.message).toBe("Enter a real date.");
    const future = validateFxRateForm({ ...base, asOf: "2026-12-10" }, TODAY).asOf;
    expect(future?.severity).toBe("warning");
    expect(future?.suggestion?.value).toBe(TODAY);
  });
});

describe("change access code form validation", () => {
  it("requires the current code", () => {
    expect(validateChangeCodeForm({ current: "", next: "longenoughcode", confirm: "longenoughcode" }).current?.message).toMatch(/current code/i);
  });

  it(`the new code must be at least ${ACCESS_CODE_MIN_LENGTH} characters`, () => {
    expect(validateChangeCodeForm({ current: "oldcode1", next: "short", confirm: "short" }).next?.message).toContain(String(ACCESS_CODE_MIN_LENGTH));
  });

  it("rejects a single repeated character and the same code as current", () => {
    expect(validateChangeCodeForm({ current: "oldcode1", next: "aaaaaaaaaaaa", confirm: "aaaaaaaaaaaa" }).next?.message).toMatch(/repeated/);
    expect(validateChangeCodeForm({ current: "samecode1", next: "samecode1", confirm: "samecode1" }).next?.message).toMatch(/same as the current/);
  });

  it("shows a live mismatch between new and confirm", () => {
    const issues = validateChangeCodeForm({ current: "oldcode1", next: "longenoughcode", confirm: "longenoughdoce" });
    expect(issues.confirm?.message).toBe("Codes don't match yet.");
    expect(validateChangeCodeForm({ current: "oldcode1", next: "longenoughcode", confirm: "longenoughcode" }).confirm).toBeUndefined();
  });

  it("never echoes the typed code in any message", () => {
    const issues = validateChangeCodeForm({ current: "oldcode1", next: "short", confirm: "short-but-different" });
    for (const issue of Object.values(issues)) expect(issue?.message).not.toContain("short");
  });

  it("strength hint is length-based and only neutral or ok, never below the minimum", () => {
    expect(codeStrengthHint("short")).toBeNull();
    expect(codeStrengthHint("12345678")).toEqual({ label: "Okay — 8 characters", tone: "neutral" });
    expect(codeStrengthHint("a".repeat(20))).toEqual(expect.objectContaining({ tone: "ok" }));
  });
});

describe("create share form validation", () => {
  const NOW = new Date("2026-12-02T10:00:00Z");
  const base: ShareFormValues = {
    resourceType: "trade",
    resourceChosen: true,
    effectiveTitle: "EURUSD long",
    codeMode: "generate",
    code: "",
    expiry: "7",
    expiresOn: "",
  };

  it("accepts a clean form", () => {
    expect(validateShareCreateForm(base, NOW)).toEqual({});
  });

  it("requires a resource unless it's a report", () => {
    expect(validateShareCreateForm({ ...base, resourceChosen: false }, NOW).resource?.message).toBe("Choose what to share.");
    expect(validateShareCreateForm({ ...base, resourceType: "report", resourceChosen: false }, NOW).resource).toBeUndefined();
  });

  it("requires a title", () => {
    expect(validateShareCreateForm({ ...base, effectiveTitle: "   " }, NOW).title?.message).toBe("Give the share a title.");
  });

  it("checks the custom code only when typing one", () => {
    expect(validateShareCreateForm({ ...base, codeMode: "own", code: "short" }, NOW).code?.message).toContain(String(ACCESS_CODE_MIN_LENGTH));
    expect(validateShareCreateForm({ ...base, codeMode: "generate", code: "short" }, NOW).code).toBeUndefined();
    expect(validateShareCreateForm({ ...base, codeMode: "own", code: "longenoughcode" }, NOW).code).toBeUndefined();
  });

  it("a custom expiry date must be real and in the future", () => {
    expect(validateShareCreateForm({ ...base, expiry: "custom", expiresOn: "" }, NOW).expiresOn?.message).toBe("Pick an expiry date.");
    expect(validateShareCreateForm({ ...base, expiry: "custom", expiresOn: "2026-02-30" }, NOW).expiresOn?.message).toBe("Enter a real date.");
    expect(validateShareCreateForm({ ...base, expiry: "custom", expiresOn: "2026-12-01" }, NOW).expiresOn?.message).toBe("The expiry date must be in the future.");
    expect(validateShareCreateForm({ ...base, expiry: "custom", expiresOn: "2026-12-02" }, NOW).expiresOn).toBeUndefined();
    expect(validateShareCreateForm({ ...base, expiry: "7", expiresOn: "" }, NOW).expiresOn).toBeUndefined();
  });
});
