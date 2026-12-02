import { describe, expect, it } from "vitest";
import {
  charCountInfo,
  checkCompareSelection,
  checkDailyDate,
  checkImageSize,
  checkReviewPeriodDate,
  checkReviewSection,
  checkRuleCompliance,
  checkTextLimit,
  completionUnavailableMessage,
  DAILY_TEXT_LIMITS,
  REVIEW_SECTION_LIMIT,
  searchQueryNote,
  validateDailyJournal,
  type DailyFormValues,
} from "@/lib/journal/writing-validation";

const TODAY = "2026-12-02";

function dailyValues(overrides: Partial<DailyFormValues> = {}): DailyFormValues {
  const base: DailyFormValues = {
    journalDate: TODAY,
    ruleCompliance: "",
    marketOutlook: "",
    preMarketPlan: "",
    htfBias: "",
    keyLevels: "",
    liquidityObjectives: "",
    expectedSetups: "",
    psychology: "",
    mistakes: "",
    lessons: "",
    reflection: "",
  };
  return { ...base, ...overrides };
}

describe("character limits", () => {
  it("stays quiet below 80% of the limit", () => {
    expect(charCountInfo("x".repeat(79), 100)).toBeNull();
  });

  it("shows a count once past 80%, and flags how far over once past the limit", () => {
    expect(charCountInfo("x".repeat(80), 100)).toEqual({ count: 80, limit: 100, over: 0 });
    const over = charCountInfo("x".repeat(105), 100);
    expect(over).toEqual({ count: 105, limit: 100, over: 5 });
  });

  it("checkTextLimit is null under the limit, an error with a trim suggestion over it", () => {
    expect(checkTextLimit("short", 100, "Notes")).toBeNull();
    const issue = checkTextLimit("x".repeat(103), 100, "Notes");
    expect(issue?.message).toContain("3 character");
    expect(issue?.suggestion?.value.length).toBe(100);
  });
});

describe("daily journal validation", () => {
  it("accepts a clean, empty-is-fine form", () => {
    expect(validateDailyJournal(dailyValues(), TODAY)).toEqual({});
  });

  it("date: rejects a bad format, warns (with a suggestion) on a future day", () => {
    expect(checkDailyDate("not-a-date", TODAY)).toMatchObject({ message: expect.stringContaining("real date") });
    expect(checkDailyDate("2026-02-30", TODAY)).toMatchObject({ message: expect.stringContaining("real date") });
    const future = checkDailyDate("2026-12-10", TODAY);
    expect(future?.severity).toBe("warning");
    expect(future?.suggestion?.value).toBe(TODAY);
    expect(checkDailyDate(TODAY, TODAY)).toBeNull();
    expect(checkDailyDate("2026-11-20", TODAY)).toBeNull();
  });

  it("rule compliance only accepts yes/partial/no (the UI itself only offers those)", () => {
    expect(checkRuleCompliance("")).toBeNull();
    expect(checkRuleCompliance("yes")).toBeNull();
    expect(checkRuleCompliance("partial")).toBeNull();
    expect(checkRuleCompliance("maybe")).toMatchObject({ message: expect.stringContaining("yes, partial or no") });
  });

  it("flags every text field over its own limit, with a trim-to-limit suggestion", () => {
    const over = Object.fromEntries(
      (Object.keys(DAILY_TEXT_LIMITS) as (keyof typeof DAILY_TEXT_LIMITS)[]).map((k) => [k, "x".repeat(DAILY_TEXT_LIMITS[k] + 10)]),
    );
    const issues = validateDailyJournal(dailyValues(over), TODAY);
    for (const key of Object.keys(DAILY_TEXT_LIMITS) as (keyof typeof DAILY_TEXT_LIMITS)[]) {
      expect(issues[key]?.suggestion?.value.length).toBe(DAILY_TEXT_LIMITS[key]);
    }
  });

  it("flags every problem at once", () => {
    const issues = validateDailyJournal(dailyValues({ journalDate: "2026-12-25", ruleCompliance: "bogus", mistakes: "x".repeat(DAILY_TEXT_LIMITS.mistakes + 1) }), TODAY);
    expect(Object.keys(issues).sort()).toEqual(["journalDate", "mistakes", "ruleCompliance"]);
  });
});

describe("image size", () => {
  it("accepts anything up to 4 MB and rejects anything over", () => {
    expect(checkImageSize("chart.png", 4 * 1024 * 1024)).toBeNull();
    const issue = checkImageSize("chart.png", 5 * 1024 * 1024);
    expect(issue?.message).toContain("chart.png");
    expect(issue?.message).toContain("4 MB");
  });
});

describe("review period validation", () => {
  it("requires a real date", () => {
    expect(checkReviewPeriodDate("weekly", "", TODAY)).toMatchObject({ message: "Pick a date." });
    expect(checkReviewPeriodDate("weekly", "nope", TODAY)).toMatchObject({ message: expect.stringContaining("real date") });
  });

  it("a period entirely in the future is an error that suggests the current period", () => {
    const issue = checkReviewPeriodDate("weekly", "2026-12-28", TODAY);
    expect(issue?.severity).toBeUndefined(); // defaults to error
    expect(issue?.message).toContain("future");
    expect(issue?.suggestion?.value).toBeTruthy();
  });

  it("a period that hasn't ended is a warning, not an error, and says it stays provisional", () => {
    // 2026-12-02 is a Wednesday; the containing week (Mon 30 Nov – Sun 6 Dec) hasn't ended.
    const issue = checkReviewPeriodDate("weekly", TODAY, TODAY);
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("provisional");
  });

  it("an ended period is clean", () => {
    expect(checkReviewPeriodDate("weekly", "2026-11-20", TODAY)).toBeNull();
  });

  it("checkReviewSection reuses the text-limit check at the review section size", () => {
    expect(checkReviewSection("short", "Wins")).toBeNull();
    const issue = checkReviewSection("x".repeat(REVIEW_SECTION_LIMIT + 1), "Wins");
    expect(issue?.message).toContain("1 character");
  });

  it("explains when Mark complete becomes available", () => {
    expect(completionUnavailableMessage("2026-12-07")).toContain("2026-12-07");
  });
});

describe("search and compare", () => {
  it("search: a note appears only for a 1-character query, not 0 or 2+", () => {
    expect(searchQueryNote("")).toBeNull();
    expect(searchQueryNote(" ")).toBeNull();
    expect(searchQueryNote("a")).toContain("2 characters");
    expect(searchQueryNote("ab")).toBeNull();
  });

  it("compare: picking the same trade twice is an error; anything else is fine", () => {
    expect(checkCompareSelection("", "")).toBeNull();
    expect(checkCompareSelection("t1", "")).toBeNull();
    expect(checkCompareSelection("t1", "t2")).toBeNull();
    expect(checkCompareSelection("t1", "t1")?.message).toContain("same trade");
  });
});
