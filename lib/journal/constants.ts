/**
 * Trading journal vocabulary: every enumerated value stored as text in the
 * tj_* tables, with its label. Client-safe (no server imports).
 */

export const ASSET_CLASSES = ["forex", "crypto"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export const ASSET_CLASS_LABELS: Record<AssetClass, string> = { forex: "Forex (EURUSD)", crypto: "Crypto" };

export const DIRECTIONS = ["long", "short"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const TRADE_STATUSES = ["open", "closed", "cancelled"] as const;
export type TradeStatus = (typeof TRADE_STATUSES)[number];

export const PUBLICATIONS = ["draft", "published", "archived"] as const;
export type Publication = (typeof PUBLICATIONS)[number];

/** Daily journals have one more state: kept, but never public. */
export const JOURNAL_PUBLICATIONS = ["draft", "published", "private", "archived"] as const;
export type JournalPublication = (typeof JOURNAL_PUBLICATIONS)[number];

export const VISIBILITIES = ["private", "public", "partial"] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const VISIBILITY_LABELS: Record<Visibility, string> = {
  private: "Private",
  public: "Public",
  partial: "Partly public",
};

/** Figures a "partly public" account can choose to show. */
export const PUBLIC_ACCOUNT_FIELDS = ["firm", "size", "balance", "pnl", "phase", "rules", "trades"] as const;
export type PublicAccountField = (typeof PUBLIC_ACCOUNT_FIELDS)[number];

export const FOREX_MARKET_TYPES = ["forex"] as const;
export const CRYPTO_MARKET_TYPES = ["cfd", "perpetual", "futures", "spot"] as const;
export type CryptoMarketType = (typeof CRYPTO_MARKET_TYPES)[number];
export const MARKET_TYPE_LABELS: Record<string, string> = {
  forex: "Spot FX",
  cfd: "CFD",
  perpetual: "Perpetual",
  futures: "Futures",
  spot: "Spot",
};

export const CONTRACT_TYPES = ["linear", "inverse"] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const QUANTITY_UNITS = ["lots", "contracts", "coins", "units"] as const;

export const ACCOUNT_KINDS = ["evaluation", "funded", "instant", "personal", "demo"] as const;
export const ACCOUNT_KIND_LABELS: Record<(typeof ACCOUNT_KINDS)[number], string> = {
  evaluation: "Evaluation",
  funded: "Funded",
  instant: "Instant funding",
  personal: "Personal",
  demo: "Demo",
};

/** Whose money: a prop-firm account (evaluation, funded, instant) or your own (personal, demo). */
export type FundingSource = "prop" | "personal";
export const FUNDING_LABELS: Record<FundingSource, string> = { prop: "Prop firm", personal: "Personal" };
export function fundingSource(accountKind: string): FundingSource {
  return accountKind === "personal" || accountKind === "demo" ? "personal" : "prop";
}

export const CHALLENGE_TYPES = ["one_step", "two_step", "three_step", "instant", "custom", "other", "none"] as const;
export type ChallengeType = (typeof CHALLENGE_TYPES)[number];
export const CHALLENGE_TYPE_LABELS: Record<ChallengeType, string> = {
  one_step: "One-step",
  two_step: "Two-step",
  three_step: "Three-step",
  instant: "Instant funding",
  custom: "Custom",
  other: "Other",
  none: "No challenge",
};

/** The phases a new account starts with; every name and count can be changed afterwards. */
export const DEFAULT_PHASES: Record<ChallengeType, { name: string; kind: PhaseKind }[]> = {
  one_step: [
    { name: "Phase 1", kind: "evaluation" },
    { name: "Funded", kind: "funded" },
  ],
  two_step: [
    { name: "Phase 1", kind: "evaluation" },
    { name: "Phase 2", kind: "evaluation" },
    { name: "Funded", kind: "funded" },
  ],
  three_step: [
    { name: "Phase 1", kind: "evaluation" },
    { name: "Phase 2", kind: "evaluation" },
    { name: "Phase 3", kind: "evaluation" },
    { name: "Funded", kind: "funded" },
  ],
  instant: [{ name: "Instant funded", kind: "instant" }],
  custom: [{ name: "Phase 1", kind: "evaluation" }],
  other: [{ name: "Phase 1", kind: "evaluation" }],
  none: [{ name: "Trading", kind: "funded" }],
};

export const ACCOUNT_STATUSES = [
  "purchased",
  "active",
  "passed",
  "failed",
  "funded",
  "breached",
  "expired",
  "suspended",
  "cancelled",
  "archived",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const PHASE_KINDS = ["evaluation", "funded", "instant"] as const;
export type PhaseKind = (typeof PHASE_KINDS)[number];
export const PHASE_STATUSES = ["pending", "active", "passed", "failed", "breached", "expired", "cancelled"] as const;
export type PhaseStatus = (typeof PHASE_STATUSES)[number];

export const TRANSACTION_KINDS = [
  "purchase",
  "reset",
  "activation",
  "fee",
  "other_expense",
  "refund",
  "payout_requested",
  "payout_approved",
  "payout_received",
  "other_income",
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];
export const TRANSACTION_KIND_LABELS: Record<TransactionKind, string> = {
  purchase: "Challenge purchase",
  reset: "Reset fee",
  activation: "Activation fee",
  fee: "Other fee",
  other_expense: "Other expense",
  refund: "Refund",
  payout_requested: "Payout requested",
  payout_approved: "Payout approved",
  payout_received: "Payout received",
  other_income: "Other income",
};

export const MEDIA_KINDS = ["before", "entry", "exit", "post", "other"] as const;
export type TradeMediaKind = (typeof MEDIA_KINDS)[number];
export const MEDIA_KIND_LABELS: Record<TradeMediaKind, string> = {
  before: "Before entry",
  entry: "Entry",
  exit: "Exit",
  post: "Post-trade analysis",
  other: "Other",
};

export const PLAN_FOLLOWED = ["yes", "no", "partial"] as const;
export type PlanFollowed = (typeof PLAN_FOLLOWED)[number];

/** EURUSD sessions; crypto trades are never given one. */
export const FOREX_SESSIONS = ["asia", "london", "overlap", "new_york", "off"] as const;
export type ForexSession = (typeof FOREX_SESSIONS)[number];
export const SESSION_LABELS: Record<ForexSession, string> = {
  asia: "Asia",
  london: "London",
  overlap: "London/New York overlap",
  new_york: "New York",
  off: "Outside main sessions",
};

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"] as const;

export const STRATEGY_KINDS = ["strategy", "setup"] as const;
export const TAG_KINDS = ["mistake", "tag"] as const;

export const REVIEW_KINDS = ["weekly", "monthly"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export const REVIEW_SCOPES = ["forex", "crypto", "combined"] as const;
export type ReviewScope = (typeof REVIEW_SCOPES)[number];

/** The Saturday review sections, kept from the original spreadsheet. */
export const WEEKLY_REFLECTION_SECTIONS = [
  ["wentWell", "What went well?"],
  ["wentWrong", "What went wrong?"],
  ["biggestMistake", "Biggest mistake"],
  ["biggestLesson", "Biggest lesson"],
  ["psychology", "Psychological observations"],
  ["strategy", "Strategy observations"],
  ["changes", "Changes for next week"],
  ["goals", "Goals for the coming week"],
  ["general", "General reflection"],
] as const;

export const MONTHLY_REFLECTION_SECTIONS = [
  ["summary", "Monthly reflection"],
  ["wentWell", "What worked"],
  ["wentWrong", "What did not"],
  ["lessons", "Lessons"],
  ["goals", "Goals for next month"],
] as const;

export const DISCLAIMER =
  "Self-reported trading-journal records. They have not been independently verified, results from evaluation accounts are not real-money returns, and nothing here is financial advice.";
