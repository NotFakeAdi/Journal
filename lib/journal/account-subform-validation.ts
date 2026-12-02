/**
 * Field-by-field checks (with a suggested fix where one exists) for the
 * account-related sub-forms that are NOT the main account form:
 * prop firms, transactions, rule templates, the rules editor, and the
 * account-dashboard dialogs (pass/fail/add phase, balance/equity readings).
 *
 * Pure and framework-free — safe to unit-test and to share with the forms
 * directly. Reuses the shared building blocks in account-validation.ts
 * (checkNumber, checkCurrency, checkPurchaseDate, isRealDate) rather than
 * redefining them.
 */

import { checkCurrency, checkNumber, checkPurchaseDate, type FieldIssue } from "./account-validation";
import type { PhaseRules } from "./calc/rules";

export type { FieldIssue };

/* --------------------------------- firms ---------------------------------- */

export type FirmFieldKey = "name" | "website";
export type FirmFormValues = { name: string; website: string };

/** "example.com" → suggest "https://example.com"; anything still unparsable is just flagged. */
export function checkWebsite(input: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    void new URL(raw);
    return null;
  } catch {
    /* fall through */
  }
  try {
    new URL(`https://${raw}`);
    return { message: "Add the protocol so this is a working link.", suggestion: { label: `Use https://${raw}`, value: `https://${raw}` } };
  } catch {
    return { message: "Enter a valid website URL, e.g. https://example.com." };
  }
}

/**
 * Name is required and must be unique (case-insensitively) among the other
 * firms already saved. `currentId` excludes the firm being edited from the
 * duplicate check. The suggestion carries the matching firm's id — the form
 * applies it by opening that firm instead of setting text.
 */
export function validateFirmForm(
  values: FirmFormValues,
  existingFirms: { id: string; name: string }[],
  currentId?: string | null,
): Partial<Record<FirmFieldKey, FieldIssue>> {
  const issues: Partial<Record<FirmFieldKey, FieldIssue>> = {};
  const name = values.name.trim();
  if (!name) {
    issues.name = { message: "Give the firm a name." };
  } else if (name.length > 120) {
    issues.name = { message: "Keep the name under 120 characters." };
  } else {
    const dup = existingFirms.find((f) => f.id !== currentId && f.name.trim().toLowerCase() === name.toLowerCase());
    if (dup) issues.name = { message: `"${name}" already exists.`, suggestion: { label: "Already exists — open it?", value: dup.id } };
  }
  const website = checkWebsite(values.website);
  if (website) issues.website = website;
  return issues;
}

/* ------------------------------ transactions ------------------------------ */

export type TransactionFieldKey = "amount" | "currency" | "occurredOn" | "payoutSplitPct";
export type TransactionFormValues = { amount: string; currency: string; occurredOn: string; payoutSplitPct: string; kind: string };

/**
 * Amounts are always entered positive — the transaction kind (set elsewhere
 * in the form) decides whether it's a cost or income. A negative entry
 * suggests the positive value instead of just rejecting it.
 */
export function checkAmount(input: string): FieldIssue | null {
  const raw = input.trim();
  if (!raw) return { message: "Enter the amount." };
  const cleaned = raw.replace(/[,\s$€£₹]/g, "");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { message: `"${raw}" isn't a number.` };
  if (cleaned !== raw) return { message: "Numbers only — no commas, spaces or currency signs.", suggestion: { label: `Use ${cleaned}`, value: cleaned } };
  if (n < 0) {
    return {
      message: "Amounts are entered as a positive number — the kind above sets whether it's a cost or income.",
      suggestion: { label: `Use ${Math.abs(n)}`, value: String(Math.abs(n)) },
    };
  }
  if (n === 0) return { message: "Enter an amount greater than zero." };
  return null;
}

export function validateTransactionForm(values: TransactionFormValues, today: string): Partial<Record<TransactionFieldKey, FieldIssue>> {
  const issues: Partial<Record<TransactionFieldKey, FieldIssue>> = {};
  const amount = checkAmount(values.amount);
  if (amount) issues.amount = amount;
  const currency = checkCurrency(values.currency);
  if (currency) issues.currency = currency;
  if (!values.occurredOn.trim()) {
    issues.occurredOn = { message: "Pick a date." };
  } else {
    const date = checkPurchaseDate(values.occurredOn, today);
    if (date) issues.occurredOn = date;
  }
  if (values.kind.startsWith("payout") && values.payoutSplitPct.trim()) {
    const split = checkNumber(values.payoutSplitPct, { min: 0, max: 100, label: "payout split" });
    if (split) issues.payoutSplitPct = split;
  }
  return issues;
}

/* -------------------------------- snapshots -------------------------------- */

export type SnapshotFieldKey = "balance" | "equity" | "takenAt";
export type SnapshotFormValues = { balance: string; equity: string; takenAt: string };

/** `nowLocal` must be in the same format as `takenAt` (both from `new Date().toISOString().slice(0, 16)`), so the comparison is apples to apples. */
export function validateSnapshotForm(values: SnapshotFormValues, nowLocal: string): Partial<Record<SnapshotFieldKey, FieldIssue>> {
  const issues: Partial<Record<SnapshotFieldKey, FieldIssue>> = {};
  const balance = checkNumber(values.balance, { label: "balance" });
  const equity = checkNumber(values.equity, { label: "equity" });
  if (balance) issues.balance = balance;
  if (equity) issues.equity = equity;
  if (!balance && !equity && !values.balance.trim() && !values.equity.trim()) {
    issues.balance = { message: "Enter a balance or an equity figure." };
  }
  if (values.takenAt.trim() && values.takenAt.trim() > nowLocal) {
    issues.takenAt = { severity: "warning", message: "This reading is timestamped in the future." };
  }
  return issues;
}

/* ------------------------------- phase end -------------------------------- */

export type PhaseEndFieldKey = "endedOn" | "endingBalance";
export type PhaseEndFormValues = { endedOn: string; endingBalance: string };

/**
 * Shared by the Pass-phase and Fail-phase dialogs. `outcome` decides which
 * side of the profit target triggers the warning: passing below target, or
 * failing at/above it, are both allowed (the owner has the final say) but
 * flagged.
 */
export function validatePhaseEndForm(
  values: PhaseEndFormValues,
  ctx: { startingBalance: number; rules: PhaseRules; outcome: "pass" | "fail"; today: string },
): Partial<Record<PhaseEndFieldKey, FieldIssue>> {
  const issues: Partial<Record<PhaseEndFieldKey, FieldIssue>> = {};
  if (!values.endedOn.trim()) {
    issues.endedOn = { message: "Enter the end date." };
  } else {
    const date = checkPurchaseDate(values.endedOn, ctx.today);
    if (date) issues.endedOn = date;
  }

  const balanceIssue = checkNumber(values.endingBalance, { required: true, label: "ending balance" });
  if (balanceIssue) {
    issues.endingBalance = balanceIssue;
  } else if (ctx.rules.profitTarget) {
    const target = ctx.rules.profitTarget.kind === "percent" ? (ctx.startingBalance * ctx.rules.profitTarget.value) / 100 : ctx.rules.profitTarget.value;
    const endingBalance = Number(values.endingBalance.trim().replace(/[,\s$€£₹]/g, ""));
    const pnl = endingBalance - ctx.startingBalance;
    if (ctx.outcome === "pass" && pnl < target) {
      issues.endingBalance = {
        severity: "warning",
        message: `This is below the profit target of ${target.toFixed(2)} (closed P&L would be ${pnl.toFixed(2)}), but you're marking the phase as passed.`,
      };
    } else if (ctx.outcome === "fail" && pnl >= target) {
      issues.endingBalance = {
        severity: "warning",
        message: `This meets or beats the profit target of ${target.toFixed(2)} (closed P&L would be ${pnl.toFixed(2)}), but you're marking the phase as failed.`,
      };
    }
  }
  return issues;
}

/* --------------------------------- phases ---------------------------------- */

export type PhaseNameFieldKey = "name";
export function validatePhaseNameForm(values: { name: string }): Partial<Record<PhaseNameFieldKey, FieldIssue>> {
  const name = values.name.trim();
  if (!name) return { name: { message: "Give the phase a name." } };
  if (name.length > 80) return { name: { message: "Keep the phase name under 80 characters." } };
  return {};
}

/* ------------------------------ rule templates ------------------------------ */

export type RuleTemplateFieldKey = "name";
export function validateRuleTemplateForm(values: { name: string }): Partial<Record<RuleTemplateFieldKey, FieldIssue>> {
  const name = values.name.trim();
  if (!name) return { name: { message: "Give the template a name." } };
  if (name.length > 120) return { name: { message: "Keep the name under 120 characters." } };
  return {};
}

/* ---------------------------------- rules ----------------------------------- */

export type RulesFieldKey =
  | "profitTarget"
  | "dailyLoss"
  | "maxDrawdown"
  | "minTradingDays"
  | "maxTradingDays"
  | "consistency"
  | "maxLeverage"
  | "maxPositionSize";

type Limit = { kind: "percent" | "amount"; value: number };

/** A percent limit can't sensibly exceed 100% of the balance it's measured against; an amount limit just has to be positive. */
function checkLimitValue(limit: Limit | null | undefined, label: string): FieldIssue | null {
  if (!limit) return null;
  const { value, kind } = limit;
  if (!Number.isFinite(value)) return { message: `Enter a number for the ${label}.` };
  if (kind === "percent") {
    if (value <= 0) return { message: `The ${label} must be greater than 0%.`, suggestion: { label: "Use 1", value: "1" } };
    if (value > 100) return { message: `A percentage of the balance can't be over 100%.`, suggestion: { label: "Use 100", value: "100" } };
  } else if (value <= 0) {
    return { message: `The ${label} must be a positive amount.`, suggestion: { label: "Use 1", value: "1" } };
  }
  return null;
}

/** Every problem in a phase's rule set, keyed by field, each with a plain explanation and (where one exists) the nearest valid value. */
export function validatePhaseRules(rules: PhaseRules): Partial<Record<RulesFieldKey, FieldIssue>> {
  const issues: Partial<Record<RulesFieldKey, FieldIssue>> = {};

  const profitTarget = checkLimitValue(rules.profitTarget, "profit target");
  if (profitTarget) issues.profitTarget = profitTarget;
  else if (rules.profitTarget && rules.profitTarget.value <= 0) {
    issues.profitTarget = { message: "Profit target must be greater than 0.", suggestion: { label: "Use 1", value: "1" } };
  }

  const dailyLoss = checkLimitValue(rules.dailyLoss, "daily loss limit");
  if (dailyLoss) issues.dailyLoss = dailyLoss;

  const maxDrawdown = checkLimitValue(rules.maxDrawdown, "maximum drawdown");
  if (maxDrawdown) issues.maxDrawdown = maxDrawdown;

  if (rules.minTradingDays != null && rules.minTradingDays < 0) {
    issues.minTradingDays = { message: "Minimum trading days can't be negative.", suggestion: { label: "Use 0", value: "0" } };
  }
  if (rules.maxTradingDays != null) {
    if (rules.maxTradingDays < 0) {
      issues.maxTradingDays = { message: "Maximum trading days can't be negative.", suggestion: { label: "Use 0", value: "0" } };
    } else if (rules.minTradingDays != null && rules.maxTradingDays < rules.minTradingDays) {
      issues.maxTradingDays = {
        message: `Maximum trading days must be at least the minimum (${rules.minTradingDays}).`,
        suggestion: { label: `Use ${rules.minTradingDays}`, value: String(rules.minTradingDays) },
      };
    }
  }

  if (rules.consistency) {
    const v = rules.consistency.maxDayShareOfProfitPct;
    if (!Number.isFinite(v) || v <= 0) {
      issues.consistency = { message: "The maximum share of one day's profit must be greater than 0%.", suggestion: { label: "Use 1", value: "1" } };
    } else if (v > 100) {
      issues.consistency = { message: "A share of profit can't be over 100%.", suggestion: { label: "Use 100", value: "100" } };
    }
  }

  if (rules.maxLeverage != null && rules.maxLeverage < 1) {
    issues.maxLeverage = { message: "Leverage must be at least 1×.", suggestion: { label: "Use 1", value: "1" } };
  }

  if (rules.maxPositionSize != null && rules.maxPositionSize <= 0) {
    issues.maxPositionSize = { message: "The maximum position size must be a positive amount.", suggestion: { label: "Use 1", value: "1" } };
  }

  return issues;
}

/** Field labels for the rules editor's own summary. */
export const RULES_FIELD_LABELS: Record<RulesFieldKey, string> = {
  profitTarget: "Profit target",
  dailyLoss: "Daily loss limit",
  maxDrawdown: "Maximum drawdown",
  minTradingDays: "Minimum trading days",
  maxTradingDays: "Maximum trading days",
  consistency: "Consistency",
  maxLeverage: "Maximum leverage",
  maxPositionSize: "Maximum position size",
};
