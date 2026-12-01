/** Cache tags. Journal reads tag themselves with these; every mutation invalidates them (lib/revalidate.ts). */
export const TAGS = {
  /** Trades, accounts, reviews, journal settings. */
  journal: "journal",
  media: "media",
  shares: "shares",
} as const;
