import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  numeric,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/*  Journal — standalone schema.                                       */
/*  Infrastructure (owner access, guest shares, media) first, then the */
/*  trading-journal tables (tj_*) carried over from BreezeSK unchanged */
/*  except where noted. See docs/ARCHITECTURE.md.                      */
/* ------------------------------------------------------------------ */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Raw bytes (Postgres bytea); node-postgres returns a Buffer. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const mediaStatus = pgEnum("media_status", ["pending", "ready"]);

/** Server-generated secrets (AUTH_SECRET fallback, owner access-code hash). Never exposed. */
export const appSecrets = pgTable("app_secrets", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Owner sessions. There is one owner and no user table: possession of the access code is the identity. */
export const ownerSessions = pgTable(
  "owner_sessions",
  {
    /** SHA-256 (hex) of the session token. The raw token only ever lives in the cookie. */
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    userAgent: text("user_agent"),
    /** HMAC of the client network; never the raw address. */
    ipHash: text("ip_hash"),
  },
  (t) => [index("owner_sessions_expires_idx").on(t.expiresAt)],
);

/** Failed/successful access-code attempts, for rate limiting (owner entrance and share entrances). */
export const accessAttempts = pgTable(
  "access_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "owner" or "share:<publicId>". */
    identifier: text("identifier").notNull(),
    ipHash: text("ip_hash").notNull(),
    success: boolean("success").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("access_attempts_identifier_idx").on(t.identifier, t.createdAt),
    index("access_attempts_ip_idx").on(t.ipHash, t.createdAt),
  ],
);

/**
 * Devices the owner has entered from. Each gets its own random token (only the SHA-256 is
 * stored). A trusted device is exempt from the per-identifier lockout only; it never grants
 * access by itself. Revoked individually, all at once, or by "sign out everywhere".
 */
export const trustedDevices = pgTable(
  "trusted_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull(),
    /** Human label, e.g. "Chrome on Windows". */
    label: text("label").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("trusted_devices_token_key").on(t.tokenHash)],
);

/** trade | weekly_review | monthly_review | report */
export type ShareResourceType = "trade" | "weekly_review" | "monthly_review" | "report";

/**
 * A read-only guest share of exactly one resource. The URL carries only the
 * unguessable `publicId`; the access code is hashed and entered separately.
 */
export const shares = pgTable(
  "shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 128-bit random, base64url. Appears in /s/<publicId>. */
    publicId: text("public_id").notNull(),
    resourceType: text("resource_type").$type<ShareResourceType>().notNull(),
    /** Trade id or review id; null for a report. */
    resourceId: uuid("resource_id"),
    /** Report definition (scope, date range, filters) or display options. */
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    title: text("title").notNull().default(""),
    /** scrypt hash of the share's access code. */
    codeHash: text("code_hash").notNull(),
    /** Whether the guest sees the trade's public notes / screenshots (private notes are never shared). */
    includeNotes: boolean("include_notes").notNull().default(true),
    includeMedia: boolean("include_media").notNull().default(true),
    /**
     * Granular guest permissions: which categories of the shared resource the guest may see
     * (see lib/share/permissions.ts). Empty for shares created before permissions existed:
     * those are read through includeNotes/includeMedia.
     */
    permissions: jsonb("permissions").$type<Record<string, boolean>>().notNull().default({}),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    accessCount: integer("access_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("shares_public_id_key").on(t.publicId), index("shares_resource_idx").on(t.resourceType, t.resourceId)],
);

/** Guest sessions, each bound to one share. Revoking or expiring the share ends them. */
export const shareSessions = pgTable(
  "share_sessions",
  {
    id: text("id").primaryKey(),
    shareId: uuid("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("share_sessions_share_idx").on(t.shareId)],
);

/** Uploaded images (trade screenshots, journal images, receipts, firm logos). Served only through /media/<id>. */
export const media = pgTable(
  "media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    width: integer("width"),
    height: integer("height"),
    alt: text("alt").notNull().default(""),
    caption: text("caption").notNull().default(""),
    credit: text("credit").notNull().default(""),
    blurDataUrl: text("blur_data_url"),
    status: mediaStatus("status").notNull().default("pending"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("media_storage_key_key").on(t.storageKey),
    index("media_created_idx").on(t.createdAt),
    index("media_status_idx").on(t.status),
  ],
);

/**
 * Image bytes for STORAGE_DRIVER=db: screenshots live in Postgres itself, so
 * production needs no object store. Keyed like the other drivers
 * (`incoming/<id>`, `media/<yyyy>/<mm>/<id>.<ext>`); read only through /media/<id>.
 */
export const mediaObjects = pgTable("media_objects", {
  key: text("key").primaryKey(),
  body: bytea("body").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const activityLog = pgTable(
  "activity_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    summary: text("summary").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_log_created_idx").on(t.createdAt)],
);

/* ------------------------------------------------------------------ */
/*  Trading journal                                                    */
/*  One shared model for both divisions (Forex: EURUSD; Crypto:        */
/*  configurable instruments). Every trade belongs to one account and  */
/*  keeps its own phase; EURUSD- and crypto-specific execution details */
/*  live in 1:1 tables. Enumerated values are text validated by zod    */
/*  (lib/journal/constants.ts) so new values need no enum migration.   */
/*  See docs/TRADING-JOURNAL.md.                                       */
/* ------------------------------------------------------------------ */

/** Money, prices and sizes: exact decimals in the database, numbers in TypeScript. */
const decimal = (name: string) => numeric(name, { precision: 28, scale: 10, mode: "number" });

export type TjAssetClass = "forex" | "crypto";
export type TjPublication = "draft" | "published" | "archived";
export type TjVisibility = "private" | "public" | "partial";

export const tjPropFirms = pgTable(
  "tj_prop_firms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    website: text("website").notNull().default(""),
    logoId: uuid("logo_id").references(() => media.id, { onDelete: "set null" }),
    description: text("description").notNull().default(""),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_prop_firms_slug_key").on(t.slug)],
);

export const tjInstruments = pgTable(
  "tj_instruments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetClass: text("asset_class").$type<TjAssetClass>().notNull(),
    symbol: text("symbol").notNull(),
    displayName: text("display_name").notNull().default(""),
    baseAsset: text("base_asset").notNull(),
    quoteCurrency: text("quote_currency").notNull(),
    /** forex | cfd | perpetual | futures | spot */
    marketType: text("market_type").notNull(),
    /** linear (P&L in the quote currency) or inverse (coin-margined, P&L in the base asset). */
    contractType: text("contract_type").notNull().default("linear"),
    settlementCurrency: text("settlement_currency").notNull(),
    /** Units of the base asset per lot/contract (EURUSD standard lot: 100000). Inverse: quote value per contract. */
    contractSize: decimal("contract_size").notNull(),
    tickSize: decimal("tick_size"),
    /** Forex only: price change that counts as one pip (EURUSD: 0.0001). */
    pipSize: decimal("pip_size"),
    pricePrecision: integer("price_precision").notNull().default(5),
    quantityPrecision: integer("quantity_precision").notNull().default(2),
    minQuantity: decimal("min_quantity"),
    /** lots | contracts | coins | units */
    quantityUnit: text("quantity_unit").notNull().default("lots"),
    /** Fractions of notional, e.g. 0.0005 = 0.05%. */
    makerFeeRate: decimal("maker_fee_rate"),
    takerFeeRate: decimal("taker_fee_rate"),
    /** Forex: round-turn commission per lot in the account currency, when the broker charges per lot. */
    commissionPerLot: decimal("commission_per_lot"),
    /** Initial margin as a fraction of notional, where the venue publishes one. */
    marginRate: decimal("margin_rate"),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_instruments_symbol_key").on(t.assetClass, t.symbol, t.marketType)],
);

/** Reusable rule sets (Account Rules); copied into a phase as a snapshot when the phase is created. */
export const tjRuleTemplates = pgTable(
  "tj_rule_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firmId: uuid("firm_id").references(() => tjPropFirms.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    assetClass: text("asset_class").$type<TjAssetClass>(),
    phaseName: text("phase_name").notNull().default(""),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("tj_rule_templates_firm_idx").on(t.firmId)],
);

export const tjAccounts = pgTable(
  "tj_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    firmId: uuid("firm_id").references(() => tjPropFirms.id, { onDelete: "restrict" }),
    nickname: text("nickname").notNull(),
    assetClass: text("asset_class").$type<TjAssetClass>().notNull(),
    marketType: text("market_type"),
    /** evaluation | funded | instant | personal | demo */
    accountKind: text("account_kind").notNull().default("evaluation"),
    /** one_step | two_step | three_step | instant | custom | other | none */
    challengeType: text("challenge_type").notNull().default("two_step"),
    platform: text("platform").notNull().default(""),
    accountSize: decimal("account_size"),
    currency: text("currency").notNull().default("USD"),
    purchaseDate: date("purchase_date"),
    purchaseFee: decimal("purchase_fee"),
    purchaseCurrency: text("purchase_currency"),
    /** purchased | active | passed | failed | funded | breached | expired | suspended | cancelled | archived */
    status: text("status").notNull().default("active"),
    startingBalance: decimal("starting_balance").notNull(),
    recordedBalance: decimal("recorded_balance"),
    recordedEquity: decimal("recorded_equity"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }),
    /** Private: broker account number / login id (never a password). Never shown publicly. */
    externalRef: text("external_ref").notNull().default(""),
    notes: text("notes").notNull().default(""),
    publicNotes: text("public_notes").notNull().default(""),
    visibility: text("visibility").$type<TjVisibility>().notNull().default("private"),
    /** For "partial" visibility: which figures the public page shows. */
    publicFields: jsonb("public_fields").$type<Record<string, boolean>>().notNull().default({}),
    timezone: text("timezone").notNull().default("UTC"),
    dailyResetTime: text("daily_reset_time").notNull().default("00:00"),
    warningThresholdPct: decimal("warning_threshold_pct").notNull().default(80),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tj_accounts_slug_key").on(t.slug),
    index("tj_accounts_asset_idx").on(t.assetClass, t.status),
    index("tj_accounts_firm_idx").on(t.firmId),
  ],
);

/** One row per phase (Phase 1, Phase 2, Funded …). Rules are a snapshot taken when the phase is created. */
export const tjAccountPhases = pgTable(
  "tj_account_phases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => tjAccounts.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    /** evaluation | funded | instant */
    kind: text("kind").notNull().default("evaluation"),
    /** pending | active | passed | failed | breached | expired | cancelled */
    status: text("status").notNull().default("pending"),
    startedOn: date("started_on"),
    endedOn: date("ended_on"),
    startingBalance: decimal("starting_balance").notNull(),
    endingBalance: decimal("ending_balance"),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
    rulesSource: text("rules_source").notNull().default(""),
    notes: text("notes").notNull().default(""),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_account_phases_position_key").on(t.accountId, t.position)],
);

/** Balance/equity readings entered by hand (or imported): the only source of equity-based figures. */
export const tjAccountSnapshots = pgTable(
  "tj_account_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => tjAccounts.id, { onDelete: "cascade" }),
    phaseId: uuid("phase_id").references(() => tjAccountPhases.id, { onDelete: "set null" }),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull(),
    balance: decimal("balance"),
    equity: decimal("equity"),
    source: text("source").notNull().default("manual"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tj_account_snapshots_account_idx").on(t.accountId, t.takenAt)],
);

/** Prop-firm cash flows: purchases, resets, fees, refunds, payouts. Amounts are positive; `kind` gives the direction. */
export const tjTransactions = pgTable(
  "tj_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firmId: uuid("firm_id").references(() => tjPropFirms.id, { onDelete: "restrict" }),
    accountId: uuid("account_id").references(() => tjAccounts.id, { onDelete: "restrict" }),
    phaseId: uuid("phase_id").references(() => tjAccountPhases.id, { onDelete: "set null" }),
    /** purchase | reset | activation | fee | other_expense | refund | payout_requested | payout_approved | payout_received | other_income */
    kind: text("kind").notNull(),
    amount: decimal("amount").notNull(),
    currency: text("currency").notNull(),
    occurredOn: date("occurred_on").notNull(),
    payoutSplitPct: decimal("payout_split_pct"),
    receiptId: uuid("receipt_id").references(() => media.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    ...timestamps,
  },
  (t) => [index("tj_transactions_date_idx").on(t.occurredOn), index("tj_transactions_account_idx").on(t.accountId)],
);

export const tjStrategies = pgTable(
  "tj_strategies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** strategy | setup */
    kind: text("kind").notNull().default("strategy"),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    assetClasses: jsonb("asset_classes").$type<TjAssetClass[]>().notNull().default(["forex", "crypto"]),
    entryRules: text("entry_rules").notNull().default(""),
    checklist: jsonb("checklist").$type<string[]>().notNull().default([]),
    timeframe: text("timeframe").notNull().default(""),
    session: text("session").notNull().default(""),
    referenceMedia: jsonb("reference_media").$type<string[]>().notNull().default([]),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_strategies_slug_key").on(t.kind, t.slug)],
);

/** Mistake tags and free trade tags. */
export const tjTags = pgTable(
  "tj_tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** mistake | tag */
    kind: text("kind").notNull().default("mistake"),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_tags_slug_key").on(t.kind, t.slug)],
);

export const tjImportBatches = pgTable("tj_import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  assetClass: text("asset_class").$type<TjAssetClass>().notNull(),
  accountId: uuid("account_id").references(() => tjAccounts.id, { onDelete: "set null" }),
  format: text("format").notNull(),
  filename: text("filename").notNull().default(""),
  rowCount: integer("row_count").notNull().default(0),
  createdCount: integer("created_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  errorCount: integer("error_count").notNull().default(0),
  errors: jsonb("errors").$type<{ row: number; message: string }[]>().notNull().default([]),
  rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tjTrades = pgTable(
  "tj_trades",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    assetClass: text("asset_class").$type<TjAssetClass>().notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => tjAccounts.id, { onDelete: "restrict" }),
    phaseId: uuid("phase_id").references(() => tjAccountPhases.id, { onDelete: "restrict" }),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => tjInstruments.id, { onDelete: "restrict" }),
    direction: text("direction").$type<"long" | "short">().notNull(),
    /** open | closed | cancelled */
    status: text("status").notNull().default("closed"),
    publication: text("publication").$type<TjPublication>().notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    tradeDate: date("trade_date").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),

    entryPrice: decimal("entry_price").notNull(),
    exitPrice: decimal("exit_price"),
    stopLoss: decimal("stop_loss"),
    takeProfit: decimal("take_profit"),
    /** Lots (Forex) or the instrument's quantity unit (Crypto). */
    quantity: decimal("quantity").notNull(),

    /** Account currency. */
    initialRisk: decimal("initial_risk"),
    riskPct: decimal("risk_pct"),
    /** stop_loss (calculated from the stop) | manual */
    riskBasis: text("risk_basis").notNull().default("stop_loss"),
    balanceAtEntry: decimal("balance_at_entry"),
    plannedRr: decimal("planned_rr"),

    currency: text("currency").notNull(),
    grossPnl: decimal("gross_pnl"),
    /** Trading fees/commission, entered as a positive cost. */
    commission: decimal("commission").notNull().default(0),
    /** Swap (Forex) or funding (perpetuals): signed, + received / − paid. */
    financing: decimal("financing").notNull().default(0),
    otherCosts: decimal("other_costs").notNull().default(0),
    netPnl: decimal("net_pnl"),
    /** calculated | manual (broker-reported) */
    pnlSource: text("pnl_source").notNull().default("calculated"),
    realizedR: decimal("realized_r"),
    /** How a non-account settlement was converted: { from, to, rate, method }. */
    conversion: jsonb("conversion").$type<{ from: string; to: string; rate: number; method: string } | null>(),
    /** Account currency; only from manual entry or price-path data. */
    mae: decimal("mae"),
    mfe: decimal("mfe"),

    session: text("session"),
    timeframe: text("timeframe").notNull().default(""),
    marketBias: text("market_bias").notNull().default(""),
    /** First entry model, kept for older readers; `entryModels` is the full list. */
    entryModel: text("entry_model").notNull().default(""),
    /** Every entry model used (OTE, liquidity sweep, MSS …), in the trader's words. */
    entryModels: jsonb("entry_models").$type<string[]>().notNull().default([]),
    /** Higher/other timeframes used for context; `timeframe` stays the execution timeframe. */
    analysisTimeframes: jsonb("analysis_timeframes").$type<string[]>().notNull().default([]),
    /** Confluences present at entry (FVG, order block, SMT, HTF level …). */
    confluences: jsonb("confluences").$type<string[]>().notNull().default([]),
    /**
     * How the size was typed: in the quote currency (e.g. 654.91 USD) or in the
     * instrument's own unit (coins/contracts/lots). `quantity` is always the
     * converted amount in the instrument's unit; this records the original.
     */
    sizeInput: jsonb("size_input").$type<{ unit: "quote" | "base" | "risk"; amount: number; currency: string; price: number } | null>(),
    /** yes | no | partial */
    planFollowed: text("plan_followed"),
    followedRules: boolean("followed_rules"),
    emotionBefore: text("emotion_before").notNull().default(""),
    emotionDuring: text("emotion_during").notNull().default(""),
    emotionAfter: text("emotion_after").notNull().default(""),
    executionRating: integer("execution_rating"),
    disciplineRating: integer("discipline_rating"),
    /** The trade idea in one or two sentences (Journal addition). */
    thesis: text("thesis").notNull().default(""),
    entryReason: text("entry_reason").notNull().default(""),
    exitReason: text("exit_reason").notNull().default(""),
    /** Shown on the public trade page when published. */
    notes: text("notes").notNull().default(""),
    lesson: text("lesson").notNull().default(""),
    /** Never shown publicly. */
    privateNotes: text("private_notes").notNull().default(""),

    /** Soft delete: set when the owner deletes the trade; it can be restored until purged. Every read excludes it. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    importBatchId: uuid("import_batch_id").references(() => tjImportBatches.id, { onDelete: "set null" }),
    externalId: text("external_id"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tj_trades_slug_key").on(t.slug),
    uniqueIndex("tj_trades_external_key").on(t.accountId, t.externalId).where(sql`external_id is not null`),
    index("tj_trades_asset_date_idx").on(t.assetClass, t.tradeDate),
    index("tj_trades_account_date_idx").on(t.accountId, t.tradeDate),
    index("tj_trades_phase_idx").on(t.phaseId),
    index("tj_trades_publication_idx").on(t.publication, t.assetClass, t.tradeDate),
  ],
);

/** EURUSD execution details (1:1 with a forex trade). */
export const tjForexDetails = pgTable("tj_forex_details", {
  tradeId: uuid("trade_id")
    .primaryKey()
    .references(() => tjTrades.id, { onDelete: "cascade" }),
  contractSize: decimal("contract_size").notNull(),
  pipSize: decimal("pip_size").notNull(),
  pips: decimal("pips"),
  /** Account currency per pip for the whole position, at close. */
  pipValue: decimal("pip_value"),
  /** Quote (USD) → account currency rate used, when the account is in neither EUR nor USD. */
  quoteToAccountRate: decimal("quote_to_account_rate"),
});

/** Crypto execution details (1:1 with a crypto trade). */
export const tjCryptoDetails = pgTable("tj_crypto_details", {
  tradeId: uuid("trade_id")
    .primaryKey()
    .references(() => tjTrades.id, { onDelete: "cascade" }),
  marketType: text("market_type").notNull(),
  contractType: text("contract_type").notNull().default("linear"),
  contractSize: decimal("contract_size").notNull(),
  settlementCurrency: text("settlement_currency").notNull(),
  leverage: decimal("leverage"),
  marginUsed: decimal("margin_used"),
  liquidationPrice: decimal("liquidation_price"),
  makerFees: decimal("maker_fees"),
  takerFees: decimal("taker_fees"),
  fundingFees: decimal("funding_fees"),
  settlementToAccountRate: decimal("settlement_to_account_rate"),
});

/** Partial entries and exits. When present, the trade's entry/exit prices are their averages. */
export const tjTradeExecutions = pgTable(
  "tj_trade_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tradeId: uuid("trade_id")
      .notNull()
      .references(() => tjTrades.id, { onDelete: "cascade" }),
    side: text("side").$type<"entry" | "exit">().notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }).notNull(),
    price: decimal("price").notNull(),
    quantity: decimal("quantity").notNull(),
    fee: decimal("fee").notNull().default(0),
    note: text("note").notNull().default(""),
  },
  (t) => [index("tj_trade_executions_trade_idx").on(t.tradeId, t.executedAt)],
);

export const tjTradeMedia = pgTable(
  "tj_trade_media",
  {
    tradeId: uuid("trade_id")
      .notNull()
      .references(() => tjTrades.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    /** before | entry | exit | post | other */
    kind: text("kind").notNull().default("other"),
    caption: text("caption").notNull().default(""),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tradeId, t.mediaId] })],
);

export const tjTradeStrategies = pgTable(
  "tj_trade_strategies",
  {
    tradeId: uuid("trade_id")
      .notNull()
      .references(() => tjTrades.id, { onDelete: "cascade" }),
    strategyId: uuid("strategy_id")
      .notNull()
      .references(() => tjStrategies.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.tradeId, t.strategyId] }), index("tj_trade_strategies_strategy_idx").on(t.strategyId)],
);

export const tjTradeTags = pgTable(
  "tj_trade_tags",
  {
    tradeId: uuid("trade_id")
      .notNull()
      .references(() => tjTrades.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tjTags.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.tradeId, t.tagId] }), index("tj_trade_tags_tag_idx").on(t.tagId)],
);

export const tjDailyJournals = pgTable(
  "tj_daily_journals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** forex | crypto */
    assetClass: text("asset_class").$type<TjAssetClass>().notNull(),
    journalDate: date("journal_date").notNull(),
    marketOutlook: text("market_outlook").notNull().default(""),
    preMarketPlan: text("pre_market_plan").notNull().default(""),
    /** Journal additions: higher-timeframe bias and the liquidity the day is drawn to. */
    htfBias: text("htf_bias").notNull().default(""),
    keyLevels: text("key_levels").notNull().default(""),
    liquidityObjectives: text("liquidity_objectives").notNull().default(""),
    expectedSetups: text("expected_setups").notNull().default(""),
    /** yes | no | partial */
    ruleCompliance: text("rule_compliance"),
    psychology: text("psychology").notNull().default(""),
    mistakes: text("mistakes").notNull().default(""),
    lessons: text("lessons").notNull().default(""),
    reflection: text("reflection").notNull().default(""),
    media: jsonb("media").$type<string[]>().notNull().default([]),
    /** draft | published | private | archived */
    publication: text("publication").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("tj_daily_journals_day_key").on(t.assetClass, t.journalDate)],
);

/** Weekly (Saturday) and monthly reviews. Figures are computed from trades; only the reflection is stored. */
export const tjReviews = pgTable(
  "tj_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** weekly | monthly */
    kind: text("kind").notNull(),
    /** forex | crypto | combined */
    scope: text("scope").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    slug: text("slug").notNull(),
    title: text("title").notNull().default(""),
    reflection: jsonb("reflection").$type<Record<string, string>>().notNull().default({}),
    /** Set when the owner marks the review complete; only allowed once the period has ended (Journal addition). */
    completedAt: timestamp("completed_at", { withTimezone: true }),
    publication: text("publication").$type<TjPublication>().notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tj_reviews_period_key").on(t.kind, t.scope, t.periodStart),
    uniqueIndex("tj_reviews_slug_key").on(t.slug),
  ],
);

/** Manual conversion rates for the reporting currency. Nothing is fetched; nothing is guessed. */
export const tjFxRates = pgTable(
  "tj_fx_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fromCurrency: text("from_currency").notNull(),
    toCurrency: text("to_currency").notNull(),
    rate: decimal("rate").notNull(),
    asOf: date("as_of").notNull(),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tj_fx_rates_key").on(t.fromCurrency, t.toCurrency, t.asOf)],
);

export const tjSettings = pgTable("tj_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
