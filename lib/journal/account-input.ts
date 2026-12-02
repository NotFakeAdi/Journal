/**
 * Zod schemas for prop-firm accounts and their phases — shared by the "new
 * account" form, the edit form and the Server Actions in
 * lib/journal/actions/accounts.ts, so client and server validate the same
 * shape. Client-safe (no server imports).
 */

import { z } from "zod";
import { rulesSchema } from "./calc/rules";
import { checkTimeZone, normalizeCurrency } from "./account-validation";
import { ACCOUNT_KINDS, ACCOUNT_STATUSES, ASSET_CLASSES, CHALLENGE_TYPES, PHASE_KINDS, VISIBILITIES } from "./constants";

const money = z.number().finite("Enter a number.");
const optionalMoney = money.nullable().default(null);
/** "$" → USD, "usd" → USD; then a 3–4 letter code (USDT is allowed). */
const currencyCode = z
  .string()
  .transform(normalizeCurrency)
  .pipe(z.string().regex(/^[A-Z]{3,4}$/, "Use a currency code such as USD, EUR, GBP or USDT."));

/** One phase row as drafted in the account form (new or already-saved phases alike). */
export const phaseDraftSchema = z.object({
  /** Existing phase id when editing a saved account; absent for a phase being added here. */
  id: z.uuid().optional(),
  name: z.string().trim().min(1, "Give the phase a name.").max(80, "Keep the phase name under 80 characters."),
  kind: z.enum(PHASE_KINDS),
  /** The template this phase's rules were copied from, kept only for reference — editing the template later never changes this snapshot. */
  ruleTemplateId: z.uuid().nullable().default(null),
  rules: rulesSchema,
});
export type PhaseDraft = z.infer<typeof phaseDraftSchema>;

export const accountFieldsSchema = z.object({
  firmId: z.uuid().nullable().default(null),
  nickname: z.string().trim().min(1, "Give the account a nickname.").max(120, "Keep the nickname under 120 characters."),
  assetClass: z.enum(ASSET_CLASSES),
  marketType: z.string().trim().max(40).nullable().default(null),
  accountKind: z.enum(ACCOUNT_KINDS),
  challengeType: z.enum(CHALLENGE_TYPES),
  platform: z.string().trim().max(80).default(""),
  accountSize: optionalMoney,
  currency: currencyCode.default("USD"),
  purchaseDate: z.string().trim().length(10).nullable().default(null),
  purchaseFee: optionalMoney,
  purchaseCurrency: currencyCode.nullable().default(null),
  status: z.enum(ACCOUNT_STATUSES),
  startingBalance: money.positive("Starting balance must be greater than zero."),
  recordedBalance: optionalMoney,
  recordedEquity: optionalMoney,
  externalRef: z.string().trim().max(200).default(""),
  notes: z.string().trim().max(4000).default(""),
  publicNotes: z.string().trim().max(2000).default(""),
  visibility: z.enum(VISIBILITIES),
  publicFields: z.record(z.string(), z.boolean()).default({}),
  timezone: z
    .string()
    .trim()
    .max(60)
    .default("UTC")
    .superRefine((zone, ctx) => {
      const issue = checkTimeZone(zone);
      if (issue) ctx.addIssue({ code: "custom", message: issue.suggestion ? `${issue.message} ${issue.suggestion.label}.` : issue.message });
    }),
  dailyResetTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM.")
    .default("00:00"),
  warningThresholdPct: z.number().min(1).max(100).default(80),
});
export type AccountFieldsValues = z.infer<typeof accountFieldsSchema>;

export const accountCreateSchema = accountFieldsSchema.extend({
  phases: z.array(phaseDraftSchema).min(1, "Add at least one phase."),
});
export type AccountCreateValues = z.infer<typeof accountCreateSchema>;

export const accountUpdateSchema = accountFieldsSchema;
export type AccountUpdateValues = z.infer<typeof accountUpdateSchema>;

/** Figures a "partly public" account can choose to show, kept strict against the real list on save. */
export function sanitizePublicFields(raw: Record<string, boolean>, allowed: readonly string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const key of allowed) if (raw[key]) out[key] = true;
  return out;
}
