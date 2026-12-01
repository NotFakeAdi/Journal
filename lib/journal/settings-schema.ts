/**
 * Journal settings (tj_settings, key "journal"). Client-safe: the settings
 * form validates with the same schema the server stores with.
 */

import { z } from "zod";
import { isValidTimeZone } from "./calc/time";

const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM.");
const zone = z.string().refine(isValidTimeZone, "Unknown time zone.");
const window = z.object({ timeZone: zone, start: hhmm, end: hhmm });

export const journalSettingsSchema = z.object({
  /** Show /journal on the public site. Off: every public journal route is a 404. */
  publicEnabled: z.boolean().default(false),
  title: z.string().trim().max(120).default("Trading journal"),
  intro: z.string().trim().max(2000).default(""),
  /** Currency for the combined overview. Amounts in other currencies need a manual rate. */
  reportingCurrency: z.string().trim().toUpperCase().length(3).default("USD"),
  /** Time zone for calendars, day-of-week and hour-of-day figures. */
  timeZone: zone.default("UTC"),
  breakevenR: z.number().min(0).max(1).default(0.05),
  breakevenAmount: z.number().min(0).default(0),
  sessions: z
    .object({ asia: window, london: window, new_york: window })
    .default({
      asia: { timeZone: "Asia/Tokyo", start: "09:00", end: "18:00" },
      london: { timeZone: "Europe/London", start: "08:00", end: "17:00" },
      new_york: { timeZone: "America/New_York", start: "08:00", end: "17:00" },
    }),
  /** Show the combined Forex + Crypto overview on /journal. */
  showCombined: z.boolean().default(true),
  disclaimer: z.string().trim().max(1000).default(""),
});

export type JournalSettings = z.infer<typeof journalSettingsSchema>;

export function parseJournalSettings(raw: unknown): JournalSettings {
  const parsed = journalSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : journalSettingsSchema.parse({});
}
