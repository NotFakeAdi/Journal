/**
 * Granular guest permissions: which categories of one shared resource a guest
 * may see. Pure and client-safe (the share form, the share list and the
 * server projections all read this one catalogue).
 *
 * Flags are stored in `shares.permissions` as `{ [key]: boolean }`, one entry
 * per category of the share's resource type. A share created before
 * permissions existed has `{}`; its flags are derived from the old
 * `includeNotes`/`includeMedia` columns so it shows exactly what it showed
 * before (see legacyPermissions).
 *
 * Presets only fill the individual flags; the flags are what is enforced.
 * Private notes are not in any category: no combination ever shares them.
 */

import { MEDIA_KINDS, MONTHLY_REFLECTION_SECTIONS, WEEKLY_REFLECTION_SECTIONS, type TradeMediaKind } from "../journal/constants";

export type ShareResourceKind = "trade" | "weekly_review" | "monthly_review" | "report";

export type PermissionDef<K extends string = string> = {
  key: K;
  label: string;
  description: string;
  /** A sub-category: only effective while its parent is granted (shown indented under it). */
  parent?: K;
  /** Groups the checklist ("Trade", "Screenshots"). */
  group: string;
};

/* --------------------------------- Trade --------------------------------- */

export const TRADE_MEDIA_PERMISSION: Record<TradeMediaKind, `media_${TradeMediaKind}`> = {
  before: "media_before",
  entry: "media_entry",
  exit: "media_exit",
  post: "media_post",
  other: "media_other",
};

export const TRADE_PERMISSIONS = [
  { key: "execution", group: "Trade", label: "Execution stats", description: "Instrument, direction, status, trade date, open and close times, session and a neutral account label." },
  { key: "prices", group: "Trade", label: "Prices", description: "Entry, exit, stop loss and take profit." },
  { key: "size", group: "Trade", label: "Position size", description: "Quantity, notional, leverage and the size as typed." },
  { key: "risk", group: "Trade", label: "Risk and R", description: "Initial risk, risk %, planned R:R and realised R." },
  { key: "pnl", group: "Trade", label: "P&L", description: "Net and gross P&L, commission, swap or funding, other costs and pips." },
  { key: "strategy", group: "Trade", label: "Strategy and setup", description: "Strategies, setups, entry models, timeframes, confluences and market bias." },
  { key: "thesis", group: "Trade", parent: "strategy", label: "Thesis", description: "The written trade thesis (part of strategy and setup)." },
  { key: "entryReason", group: "Trade", label: "Entry reasoning", description: "Why the trade was entered." },
  { key: "exitReason", group: "Trade", label: "Exit reasoning", description: "Why the trade was closed." },
  { key: "psychology", group: "Trade", label: "Psychology", description: "Emotions before, during and after the trade." },
  { key: "discipline", group: "Trade", label: "Discipline", description: "Discipline rating, plan followed and rules followed." },
  { key: "executionRating", group: "Trade", label: "Execution rating", description: "The 1–5 execution rating." },
  { key: "mistakes", group: "Trade", label: "Mistake tags", description: "The mistakes tagged on this trade." },
  { key: "notes", group: "Trade", label: "Notes and lesson", description: "Trade notes and the lesson. Private notes are never shared." },
  { key: "media_before", group: "Screenshots", label: "Before entry", description: "Screenshots taken before the entry." },
  { key: "media_entry", group: "Screenshots", label: "Entry", description: "Screenshots of the entry." },
  { key: "media_exit", group: "Screenshots", label: "Exit", description: "Screenshots of the exit." },
  { key: "media_post", group: "Screenshots", label: "Post-trade analysis", description: "Post-trade analysis screenshots." },
  { key: "media_other", group: "Screenshots", label: "Other", description: "Any other screenshots on this trade." },
] as const satisfies readonly PermissionDef[];

export type TradePermission = (typeof TRADE_PERMISSIONS)[number]["key"];

/* -------------------------------- Reviews -------------------------------- */

export const REVIEW_PERMISSIONS = [
  { key: "stats", group: "Report", label: "Performance statistics", description: "Trade counts, wins and losses, win rate, trading days, best and worst trades, long vs short, sessions and instruments." },
  { key: "pnl", group: "Report", label: "P&L and R", description: "Every money and R figure: net P&L, expectancy, profit factor, closed-trade drawdown, total and average R, R per day or week." },
  { key: "strategy", group: "Report", label: "Strategy observations", description: "Setup and strategy performance, and the written strategy observations." },
  { key: "psychology", group: "Report", label: "Psychological observations", description: "Execution quality (rule compliance, plan followed, average ratings) and the written psychological observations." },
  { key: "mistakes", group: "Report", label: "Mistakes", description: "Mistake counts, recurring mistakes and the written biggest mistake." },
  { key: "reflection", group: "Writing", label: "Written reflection", description: "What went well, what went wrong, and the monthly reflection." },
  { key: "lessons", group: "Writing", label: "Lessons", description: "The biggest lesson or lessons." },
  { key: "goals", group: "Writing", label: "Next-period goals", description: "Goals and changes for the next week or month." },
  { key: "notes", group: "Writing", label: "General notes", description: "The general reflection section." },
] as const satisfies readonly PermissionDef[];

export type ReviewPermission = (typeof REVIEW_PERMISSIONS)[number]["key"];

/** Every written reflection section belongs to exactly one category. */
export const WEEKLY_SECTION_PERMISSION: Record<(typeof WEEKLY_REFLECTION_SECTIONS)[number][0], ReviewPermission> = {
  wentWell: "reflection",
  wentWrong: "reflection",
  biggestMistake: "mistakes",
  biggestLesson: "lessons",
  psychology: "psychology",
  strategy: "strategy",
  changes: "goals",
  goals: "goals",
  general: "notes",
};

export const MONTHLY_SECTION_PERMISSION: Record<(typeof MONTHLY_REFLECTION_SECTIONS)[number][0], ReviewPermission> = {
  summary: "reflection",
  wentWell: "reflection",
  wentWrong: "reflection",
  lessons: "lessons",
  goals: "goals",
};

export function reflectionSectionPermission(kind: "weekly" | "monthly", key: string): ReviewPermission | null {
  const map: Record<string, ReviewPermission> = kind === "weekly" ? WEEKLY_SECTION_PERMISSION : MONTHLY_SECTION_PERMISSION;
  return Object.hasOwn(map, key) ? map[key] : null;
}

/**
 * Each block of the computed review report and the category that grants it.
 * Within a granted block, money and R figures also need "pnl".
 */
export const REVIEW_BLOCK_PERMISSION = {
  /** Trade counts, W/L/BE, win rate, trading days. */
  overall: "stats",
  /** Net P&L, expectancy, profit factor, closed-trade drawdown, total/average R, combined conversion. */
  money: "pnl",
  /** R per trading day (weekly) or per week (monthly). */
  rChart: "pnl",
  /** Best and worst trade, best instrument, long vs short. */
  performance: "stats",
  /** Best and worst setup, setup and strategy breakdown. */
  setups: "strategy",
  /** Rule compliance, plan followed, average execution and discipline ratings. */
  execution: "psychology",
  /** Mistake counts, recurring mistakes, mistakes by week. */
  mistakes: "mistakes",
  /** Forex session breakdown. */
  sessions: "stats",
  /** Instrument breakdown. */
  instruments: "stats",
  /** Monthly: week-by-week table (counts; R and net need "pnl"). */
  weeks: "stats",
} as const satisfies Record<string, ReviewPermission>;

export type ReviewBlock = keyof typeof REVIEW_BLOCK_PERMISSION;

/* -------------------------------- Reports -------------------------------- */

export const REPORT_PERMISSIONS = [
  { key: "stats", group: "Report", label: "Statistics", description: "Trade counts, win rate, trading days, rule compliance, highlights and the long, short and session breakdown." },
  { key: "pnl", group: "Report", label: "P&L and R", description: "Money per currency (never combined), profit factor, expectancy, closed-trade drawdown and every R figure." },
  { key: "equity", group: "Report", label: "Equity curve", description: "Cumulative closed-trade P&L per currency, in trade order." },
] as const satisfies readonly PermissionDef[];

export type ReportPermission = (typeof REPORT_PERMISSIONS)[number]["key"];

/* ------------------------------- Catalogue -------------------------------- */

export type PermissionFlags = Record<string, boolean>;

export function permissionCatalogue(resourceType: ShareResourceKind): readonly PermissionDef[] {
  if (resourceType === "trade") return TRADE_PERMISSIONS;
  if (resourceType === "report") return REPORT_PERMISSIONS;
  return REVIEW_PERMISSIONS;
}

/**
 * Exactly one boolean per category of `resourceType`; unknown keys and
 * non-boolean values are dropped (missing → false). A sub-category is false
 * whenever its parent is.
 */
export function normalizePermissions(resourceType: ShareResourceKind, raw: unknown): PermissionFlags {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: PermissionFlags = {};
  for (const def of permissionCatalogue(resourceType)) out[def.key] = Object.hasOwn(source, def.key) && source[def.key] === true;
  for (const def of permissionCatalogue(resourceType)) if (def.parent && !out[def.parent]) out[def.key] = false;
  return out;
}

/** True when nothing was ever stored (a share from before permissions existed). */
export function isLegacyPermissions(raw: unknown): boolean {
  return !raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length === 0;
}

/**
 * The flags matching what a pre-permissions share showed:
 * - trade: every trade field; the written notes (thesis, entry and exit
 *   reasoning, notes and lesson, mistakes) only with includeNotes; every
 *   screenshot only with includeMedia;
 * - review and report: everything (they had no options).
 */
export function legacyPermissions(resourceType: ShareResourceKind, legacy: { includeNotes: boolean; includeMedia: boolean }): PermissionFlags {
  if (resourceType !== "trade") return presetPermissions(resourceType, "full");
  const flags: Record<TradePermission, boolean> = {
    execution: true,
    prices: true,
    size: true,
    risk: true,
    pnl: true,
    strategy: true,
    thesis: legacy.includeNotes,
    entryReason: legacy.includeNotes,
    exitReason: legacy.includeNotes,
    psychology: true,
    discipline: true,
    executionRating: true,
    mistakes: legacy.includeNotes,
    notes: legacy.includeNotes,
    media_before: legacy.includeMedia,
    media_entry: legacy.includeMedia,
    media_exit: legacy.includeMedia,
    media_post: legacy.includeMedia,
    media_other: legacy.includeMedia,
  };
  return normalizePermissions("trade", flags);
}

/** The flags a share actually grants: stored flags, or the legacy derivation for `{}`. */
export function effectivePermissions(
  resourceType: ShareResourceKind,
  stored: unknown,
  legacy: { includeNotes: boolean; includeMedia: boolean },
): PermissionFlags {
  return isLegacyPermissions(stored) ? legacyPermissions(resourceType, legacy) : normalizePermissions(resourceType, stored);
}

/** Read one flag (a sub-category also needs its parent). */
export function allows(flags: PermissionFlags, key: string): boolean {
  return flags[key] === true;
}

/* -------------------------------- Presets -------------------------------- */

export type SharePreset = "performance" | "full";
export type SharePresetChoice = SharePreset | "custom";

export const SHARE_PRESET_LABELS: Record<SharePresetChoice, string> = {
  performance: "Performance only",
  full: "Full breakdown",
  custom: "Custom",
};

export const SHARE_PRESET_DESCRIPTIONS: Record<SharePresetChoice, string> = {
  performance: "Numbers only: no writing, psychology or screenshots.",
  full: "Everything in the list. Private notes are still never shared.",
  custom: "Pick the categories yourself.",
};

/** A new share starts private-leaning. */
export const DEFAULT_SHARE_PRESET: SharePreset = "performance";

const PERFORMANCE: Record<ShareResourceKind, readonly string[]> = {
  trade: ["execution", "prices", "size", "risk", "pnl"] satisfies TradePermission[],
  weekly_review: ["stats", "pnl"] satisfies ReviewPermission[],
  monthly_review: ["stats", "pnl"] satisfies ReviewPermission[],
  report: ["stats", "pnl", "equity"] satisfies ReportPermission[],
};

export function presetPermissions(resourceType: ShareResourceKind, preset: SharePreset): PermissionFlags {
  const on = preset === "full" ? permissionCatalogue(resourceType).map((d) => d.key) : PERFORMANCE[resourceType];
  return normalizePermissions(resourceType, Object.fromEntries(on.map((k) => [k, true])));
}

export function defaultPermissions(resourceType: ShareResourceKind): PermissionFlags {
  return presetPermissions(resourceType, DEFAULT_SHARE_PRESET);
}

/** Which preset the flags match, or "custom". */
export function matchPreset(resourceType: ShareResourceKind, flags: PermissionFlags): SharePresetChoice {
  const norm = normalizePermissions(resourceType, flags);
  for (const preset of ["performance", "full"] as const) {
    const p = presetPermissions(resourceType, preset);
    if (Object.keys(p).every((k) => p[k] === norm[k])) return preset;
  }
  return "custom";
}

/** Flips one category, keeping sub-categories consistent with their parent. */
export function togglePermission(resourceType: ShareResourceKind, flags: PermissionFlags, key: string, value: boolean): PermissionFlags {
  const next = { ...normalizePermissions(resourceType, flags), [key]: value };
  const def = permissionCatalogue(resourceType).find((d) => d.key === key);
  // Turning a sub-category on turns its parent on too.
  if (value && def?.parent) next[def.parent] = true;
  return normalizePermissions(resourceType, next);
}

/** Labels of the granted categories, in catalogue order (sub-categories included). */
export function grantedLabels(resourceType: ShareResourceKind, flags: PermissionFlags): string[] {
  const norm = normalizePermissions(resourceType, flags);
  return permissionCatalogue(resourceType)
    .filter((d) => norm[d.key])
    .map((d) => (d.group === "Screenshots" ? `${d.label} screenshots` : d.label));
}

/** "Performance only", "Full breakdown", or "Custom: Execution stats, P&L, …" for the share list. */
export function permissionSummary(resourceType: ShareResourceKind, flags: PermissionFlags): string {
  const preset = matchPreset(resourceType, flags);
  if (preset !== "custom") return SHARE_PRESET_LABELS[preset];
  const labels = grantedLabels(resourceType, flags);
  return labels.length ? `Custom: ${labels.join(", ")}` : "Custom: nothing but the title";
}

/** The screenshot kinds a trade share may serve. */
export function allowedMediaKinds(flags: PermissionFlags): TradeMediaKind[] {
  return MEDIA_KINDS.filter((k) => allows(flags, TRADE_MEDIA_PERMISSION[k]));
}

/** Whether any written-note category is granted (kept in sync with the legacy includeNotes column). */
export function grantsAnyNotes(flags: PermissionFlags): boolean {
  return (["thesis", "entryReason", "exitReason", "mistakes", "notes"] as const).some((k) => allows(flags, k));
}
