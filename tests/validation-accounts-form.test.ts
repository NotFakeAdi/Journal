import { describe, expect, it } from "vitest";
import { accountFieldsSchema } from "@/lib/journal/account-input";
import { checkCurrency, checkTimeZone, normalizeCurrency, parseUtcOffset, suggestTimeZone, validateAccountForm, type AccountFormValues } from "@/lib/journal/account-validation";

const base: AccountFormValues = {
  nickname: "Breakout 5K",
  platform: "",
  accountSize: "",
  currency: "USD",
  startingBalance: "5000",
  recordedBalance: "4996",
  recordedEquity: "4994",
  purchaseDate: "",
  purchaseFee: "33",
  purchaseCurrency: "",
  timezone: "Asia/Kolkata",
  dailyResetTime: "05:30",
  warningThresholdPct: "80",
  phaseNames: ["Phase 1"],
};
const TODAY = "2026-12-02";

describe("account form validation", () => {
  it("accepts a clean form", () => {
    expect(validateAccountForm(base, TODAY)).toEqual({});
  });

  it("reproduces the reported form: UTC+5.30, $ and a future date each get a fix", () => {
    const issues = validateAccountForm({ ...base, timezone: "UTC+5.30", purchaseCurrency: "$", purchaseDate: "2026-12-10" }, TODAY);
    expect(issues.timezone?.suggestion?.value).toBe("Asia/Kolkata");
    expect(issues.purchaseCurrency?.suggestion?.value).toBe("USD");
    expect(issues.purchaseDate?.severity).toBe("warning");
    expect(issues.purchaseDate?.suggestion?.value).toBe("2026-10-12");
  });

  it("flags every bad entry at once", () => {
    const issues = validateAccountForm({ ...base, nickname: " ", startingBalance: "0", currency: "", warningThresholdPct: "150", dailyResetTime: "", phaseNames: [] }, TODAY);
    expect(Object.keys(issues).sort()).toEqual(["currency", "dailyResetTime", "nickname", "phases", "startingBalance", "warningThresholdPct"].sort());
    expect(issues.warningThresholdPct?.suggestion?.value).toBe("100");
  });

  it("cleans numbers typed with commas or symbols", () => {
    const issues = validateAccountForm({ ...base, startingBalance: "5,000", purchaseFee: "$33" }, TODAY);
    expect(issues.startingBalance?.suggestion?.value).toBe("5000");
    expect(issues.purchaseFee?.suggestion?.value).toBe("33");
  });

  it("time zones: offsets, abbreviations and city names map to IANA zones", () => {
    expect(parseUtcOffset("UTC+5.30")).toBe(330);
    expect(parseUtcOffset("GMT-05:00")).toBe(-300);
    expect(suggestTimeZone("IST")).toBe("Asia/Kolkata");
    expect(suggestTimeZone("new york")).toBe("America/New_York");
    expect(suggestTimeZone("kolkata")).toBe("Asia/Kolkata");
    expect(checkTimeZone("Europe/London")).toBeNull();
    expect(checkTimeZone("Mars/Base")?.suggestion).toBeUndefined();
  });

  it("currencies: symbols map to codes", () => {
    expect(normalizeCurrency(" $ ")).toBe("USD");
    expect(normalizeCurrency("€")).toBe("EUR");
    expect(checkCurrency("usdt")).toBeNull();
    expect(checkCurrency("dollars x")?.suggestion?.value).toBe("USD");
  });

  it("server schema accepts the shorthand and rejects an unknown zone with the suggestion", () => {
    const ok = accountFieldsSchema.safeParse({ ...serverBase(), purchaseCurrency: "$", timezone: "Asia/Kolkata" });
    expect(ok.success && ok.data.purchaseCurrency).toBe("USD");
    const bad = accountFieldsSchema.safeParse({ ...serverBase(), timezone: "UTC+5.30" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toContain("Asia/Kolkata");
  });
});

function serverBase() {
  return {
    nickname: "X",
    assetClass: "forex",
    accountKind: "evaluation",
    challengeType: "one_step",
    status: "active",
    startingBalance: 5000,
    visibility: "private",
  };
}
