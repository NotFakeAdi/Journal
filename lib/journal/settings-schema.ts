/**
 * Journal settings (tj_settings, key "journal"). Client-safe: the settings
 * form validates with the same schema the server stores with.
 */

import { z } from "zod";
import { checkTimeZone, normalizeCurrency } from "./account-validation";

const hhmm = z.string().trim().regex(/^\d{2}:\d{2}$/, "Use a 24-hour time such as 09:00 or 17:30.");
/** Accepts the same shorthand the form's live checker suggests ("UTC+5.30", "IST"), with the same message. */
const zone = z
  .string()
  .trim()
  .max(60)
  .superRefine((value, ctx) => {
    const issue = checkTimeZone(value);
    if (issue) ctx.addIssue({ code: "custom", message: issue.suggestion ? `${issue.message} ${issue.suggestion.label}.` : issue.message });
  });
/** "$" → USD, "usd" → USD; then a 3–4 letter code (USDT is allowed) — same normaliser as the account form. */
const currencyCode = z
  .string()
  .transform(normalizeCurrency)
  .pipe(z.string().regex(/^[A-Z]{3,4}$/, "Use a currency code such as USD, EUR, GBP or USDT."));
const window = z
  .object({ timeZone: zone, start: hhmm, end: hhmm })
  .refine((w) => w.start !== w.end, { message: "Start and end can't be the same time.", path: ["end"] });

export const journalSettingsSchema = z.object({
  /** Currency for the combined overview. Amounts in other currencies need a manual rate. */
  reportingCurrency: currencyCode.default("USD"),
  /** Time zone for calendars, day-of-week and hour-of-day figures. */
  timeZone: zone.default("UTC"),
  breakevenR: z.number().min(0, "Breakeven R can't be negative.").max(1, "Breakeven R must be 1 or less.").default(0.05),
  breakevenAmount: z.number().min(0, "Breakeven amount can't be negative.").default(0),
  sessions: z
    .object({ asia: window, london: window, new_york: window })
    .default({
      asia: { timeZone: "Asia/Tokyo", start: "09:00", end: "18:00" },
      london: { timeZone: "Europe/London", start: "08:00", end: "17:00" },
      new_york: { timeZone: "America/New_York", start: "08:00", end: "17:00" },
    }),
});

export type JournalSettings = z.infer<typeof journalSettingsSchema>;

export function parseJournalSettings(raw: unknown): JournalSettings {
  const parsed = journalSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : journalSettingsSchema.parse({});
}
