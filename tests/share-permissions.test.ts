/** Pure guest-permission helpers: catalogue, presets, legacy derivation, section and block mapping. */
import { describe, expect, it } from "vitest";
import { MEDIA_KINDS, MONTHLY_REFLECTION_SECTIONS, WEEKLY_REFLECTION_SECTIONS } from "@/lib/journal/constants";
import {
  allowedMediaKinds,
  defaultPermissions,
  effectivePermissions,
  grantedLabels,
  isLegacyPermissions,
  legacyPermissions,
  matchPreset,
  MONTHLY_SECTION_PERMISSION,
  normalizePermissions,
  permissionCatalogue,
  permissionSummary,
  presetPermissions,
  reflectionSectionPermission,
  REPORT_PERMISSIONS,
  REVIEW_BLOCK_PERMISSION,
  REVIEW_PERMISSIONS,
  togglePermission,
  TRADE_PERMISSIONS,
  WEEKLY_SECTION_PERMISSION,
  type ShareResourceKind,
} from "@/lib/share/permissions";

const TYPES: ShareResourceKind[] = ["trade", "weekly_review", "monthly_review", "report"];

describe("permission catalogue", () => {
  it("every category has a unique key, a label and a description", () => {
    for (const type of TYPES) {
      const keys = permissionCatalogue(type).map((d) => d.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const d of permissionCatalogue(type)) {
        expect(d.label.length).toBeGreaterThan(0);
        expect(d.description.length).toBeGreaterThan(0);
        if (d.parent) expect(keys).toContain(d.parent);
      }
    }
  });

  it("trade screenshots have one category per media kind", () => {
    for (const kind of MEDIA_KINDS) expect(TRADE_PERMISSIONS.some((d) => d.key === `media_${kind}`)).toBe(true);
  });

  it("no category mentions or grants private notes", () => {
    for (const d of [...TRADE_PERMISSIONS, ...REVIEW_PERMISSIONS, ...REPORT_PERMISSIONS]) expect(d.key.toLowerCase()).not.toContain("private");
  });

  it("maps every reflection section to exactly one review category", () => {
    const reviewKeys = REVIEW_PERMISSIONS.map((d) => d.key) as string[];
    expect(Object.keys(WEEKLY_SECTION_PERMISSION).sort()).toEqual(WEEKLY_REFLECTION_SECTIONS.map(([k]) => k).sort());
    expect(Object.keys(MONTHLY_SECTION_PERMISSION).sort()).toEqual(MONTHLY_REFLECTION_SECTIONS.map(([k]) => k).sort());
    for (const [k] of WEEKLY_REFLECTION_SECTIONS) expect(reviewKeys).toContain(reflectionSectionPermission("weekly", k));
    for (const [k] of MONTHLY_REFLECTION_SECTIONS) expect(reviewKeys).toContain(reflectionSectionPermission("monthly", k));
    expect(reflectionSectionPermission("weekly", "toString")).toBeNull();
    expect(reflectionSectionPermission("monthly", "unknown")).toBeNull();
  });

  it("maps every computed review block to a review category", () => {
    const reviewKeys = REVIEW_PERMISSIONS.map((d) => d.key) as string[];
    for (const category of Object.values(REVIEW_BLOCK_PERMISSION)) expect(reviewKeys).toContain(category);
  });
});

describe("normalising and presets", () => {
  it("keeps only known boolean flags, one per category", () => {
    const flags = normalizePermissions("trade", { pnl: true, notes: "yes", privateNotes: true, __proto__: { execution: true }, bogus: true });
    expect(Object.keys(flags).sort()).toEqual(TRADE_PERMISSIONS.map((d) => d.key).sort());
    expect(flags.pnl).toBe(true);
    expect(flags.notes).toBe(false);
    expect(flags.execution).toBe(false);
    expect("privateNotes" in flags).toBe(false);
    expect(normalizePermissions("report", null)).toEqual({ stats: false, pnl: false, equity: false });
    expect(normalizePermissions("report", [true])).toEqual({ stats: false, pnl: false, equity: false });
  });

  it("a sub-category is off while its parent is off; turning it on turns the parent on", () => {
    expect(normalizePermissions("trade", { thesis: true }).thesis).toBe(false);
    const on = togglePermission("trade", normalizePermissions("trade", {}), "thesis", true);
    expect(on.thesis).toBe(true);
    expect(on.strategy).toBe(true);
    const off = togglePermission("trade", on, "strategy", false);
    expect(off.thesis).toBe(false);
  });

  it("presets only fill flags; new shares default to Performance only", () => {
    expect(presetPermissions("trade", "performance")).toMatchObject({ execution: true, prices: true, size: true, risk: true, pnl: true, notes: false, psychology: false, media_entry: false });
    expect(Object.values(presetPermissions("trade", "full")).every(Boolean)).toBe(true);
    expect(presetPermissions("weekly_review", "performance")).toMatchObject({ stats: true, pnl: true, reflection: false, mistakes: false });
    expect(presetPermissions("report", "performance")).toEqual({ stats: true, pnl: true, equity: true });
    for (const type of TYPES) {
      expect(defaultPermissions(type)).toEqual(presetPermissions(type, "performance"));
      expect(matchPreset(type, presetPermissions(type, "performance"))).toBe("performance");
      expect(matchPreset(type, presetPermissions(type, "full"))).toBe(type === "report" ? "performance" : "full");
    }
    expect(matchPreset("trade", { ...presetPermissions("trade", "performance"), notes: true })).toBe("custom");
  });

  it("summarises a share's flags for the list", () => {
    expect(permissionSummary("trade", presetPermissions("trade", "performance"))).toBe("Performance only");
    expect(permissionSummary("weekly_review", presetPermissions("weekly_review", "full"))).toBe("Full breakdown");
    expect(permissionSummary("trade", { pnl: true, media_exit: true })).toBe("Custom: P&L, Exit screenshots");
    expect(permissionSummary("trade", {})).toBe("Custom: nothing but the title");
    expect(grantedLabels("weekly_review", { goals: true, stats: true })).toEqual(["Performance statistics", "Next-period goals"]);
  });

  it("screenshots: only the granted kinds", () => {
    expect(allowedMediaKinds(normalizePermissions("trade", { media_entry: true, media_post: true }))).toEqual(["entry", "post"]);
    expect(allowedMediaKinds(presetPermissions("trade", "performance"))).toEqual([]);
  });
});

describe("legacy shares (permissions {})", () => {
  it("is legacy only when nothing was stored", () => {
    expect(isLegacyPermissions({})).toBe(true);
    expect(isLegacyPermissions(null)).toBe(true);
    expect(isLegacyPermissions({ pnl: false })).toBe(false);
  });

  it("a trade share shows every trade field; notes and screenshots follow the old switches", () => {
    const notesOnly = legacyPermissions("trade", { includeNotes: true, includeMedia: false });
    for (const k of ["execution", "prices", "size", "risk", "pnl", "strategy", "psychology", "discipline", "executionRating"]) expect(notesOnly[k]).toBe(true);
    for (const k of ["thesis", "entryReason", "exitReason", "mistakes", "notes"]) expect(notesOnly[k]).toBe(true);
    expect(allowedMediaKinds(notesOnly)).toEqual([]);

    const mediaOnly = legacyPermissions("trade", { includeNotes: false, includeMedia: true });
    for (const k of ["thesis", "entryReason", "exitReason", "mistakes", "notes"]) expect(mediaOnly[k]).toBe(false);
    expect(mediaOnly.strategy).toBe(true);
    expect(allowedMediaKinds(mediaOnly)).toEqual([...MEDIA_KINDS]);
  });

  it("review and report shares had no options: everything", () => {
    for (const type of ["weekly_review", "monthly_review", "report"] as const) {
      expect(legacyPermissions(type, { includeNotes: false, includeMedia: false })).toEqual(presetPermissions(type, "full"));
    }
  });

  it("stored flags win over the old switches", () => {
    expect(effectivePermissions("trade", { pnl: true }, { includeNotes: true, includeMedia: true })).toEqual(normalizePermissions("trade", { pnl: true }));
    expect(effectivePermissions("trade", {}, { includeNotes: true, includeMedia: true })).toEqual(legacyPermissions("trade", { includeNotes: true, includeMedia: true }));
  });
});
