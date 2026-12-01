CREATE TYPE "public"."media_status" AS ENUM('pending', 'ready');--> statement-breakpoint
CREATE TABLE "access_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"ip_hash" text NOT NULL,
	"success" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"summary" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_secrets" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" text NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"width" integer,
	"height" integer,
	"alt" text DEFAULT '' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"credit" text DEFAULT '' NOT NULL,
	"blur_data_url" text,
	"status" "media_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "owner_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_agent" text,
	"ip_hash" text
);
--> statement-breakpoint
CREATE TABLE "share_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"share_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"code_hash" text NOT NULL,
	"include_notes" boolean DEFAULT true NOT NULL,
	"include_media" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_accessed_at" timestamp with time zone,
	"access_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_account_phases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'evaluation' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"started_on" date,
	"ended_on" date,
	"starting_balance" numeric(28, 10) NOT NULL,
	"ending_balance" numeric(28, 10),
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rules_source" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_account_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"phase_id" uuid,
	"taken_at" timestamp with time zone NOT NULL,
	"balance" numeric(28, 10),
	"equity" numeric(28, 10),
	"source" text DEFAULT 'manual' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"firm_id" uuid,
	"nickname" text NOT NULL,
	"asset_class" text NOT NULL,
	"market_type" text,
	"account_kind" text DEFAULT 'evaluation' NOT NULL,
	"challenge_type" text DEFAULT 'two_step' NOT NULL,
	"platform" text DEFAULT '' NOT NULL,
	"account_size" numeric(28, 10),
	"currency" text DEFAULT 'USD' NOT NULL,
	"purchase_date" date,
	"purchase_fee" numeric(28, 10),
	"purchase_currency" text,
	"status" text DEFAULT 'active' NOT NULL,
	"starting_balance" numeric(28, 10) NOT NULL,
	"recorded_balance" numeric(28, 10),
	"recorded_equity" numeric(28, 10),
	"recorded_at" timestamp with time zone,
	"external_ref" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"public_notes" text DEFAULT '' NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"public_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"daily_reset_time" text DEFAULT '00:00' NOT NULL,
	"warning_threshold_pct" numeric(28, 10) DEFAULT 80 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_crypto_details" (
	"trade_id" uuid PRIMARY KEY NOT NULL,
	"market_type" text NOT NULL,
	"contract_type" text DEFAULT 'linear' NOT NULL,
	"contract_size" numeric(28, 10) NOT NULL,
	"settlement_currency" text NOT NULL,
	"leverage" numeric(28, 10),
	"margin_used" numeric(28, 10),
	"liquidation_price" numeric(28, 10),
	"maker_fees" numeric(28, 10),
	"taker_fees" numeric(28, 10),
	"funding_fees" numeric(28, 10),
	"settlement_to_account_rate" numeric(28, 10)
);
--> statement-breakpoint
CREATE TABLE "tj_daily_journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_class" text NOT NULL,
	"journal_date" date NOT NULL,
	"market_outlook" text DEFAULT '' NOT NULL,
	"pre_market_plan" text DEFAULT '' NOT NULL,
	"htf_bias" text DEFAULT '' NOT NULL,
	"key_levels" text DEFAULT '' NOT NULL,
	"liquidity_objectives" text DEFAULT '' NOT NULL,
	"expected_setups" text DEFAULT '' NOT NULL,
	"rule_compliance" text,
	"psychology" text DEFAULT '' NOT NULL,
	"mistakes" text DEFAULT '' NOT NULL,
	"lessons" text DEFAULT '' NOT NULL,
	"reflection" text DEFAULT '' NOT NULL,
	"media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"publication" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_forex_details" (
	"trade_id" uuid PRIMARY KEY NOT NULL,
	"contract_size" numeric(28, 10) NOT NULL,
	"pip_size" numeric(28, 10) NOT NULL,
	"pips" numeric(28, 10),
	"pip_value" numeric(28, 10),
	"quote_to_account_rate" numeric(28, 10)
);
--> statement-breakpoint
CREATE TABLE "tj_fx_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_currency" text NOT NULL,
	"to_currency" text NOT NULL,
	"rate" numeric(28, 10) NOT NULL,
	"as_of" date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_class" text NOT NULL,
	"account_id" uuid,
	"format" text NOT NULL,
	"filename" text DEFAULT '' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rolled_back_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_class" text NOT NULL,
	"symbol" text NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"base_asset" text NOT NULL,
	"quote_currency" text NOT NULL,
	"market_type" text NOT NULL,
	"contract_type" text DEFAULT 'linear' NOT NULL,
	"settlement_currency" text NOT NULL,
	"contract_size" numeric(28, 10) NOT NULL,
	"tick_size" numeric(28, 10),
	"pip_size" numeric(28, 10),
	"price_precision" integer DEFAULT 5 NOT NULL,
	"quantity_precision" integer DEFAULT 2 NOT NULL,
	"min_quantity" numeric(28, 10),
	"quantity_unit" text DEFAULT 'lots' NOT NULL,
	"maker_fee_rate" numeric(28, 10),
	"taker_fee_rate" numeric(28, 10),
	"commission_per_lot" numeric(28, 10),
	"margin_rate" numeric(28, 10),
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_prop_firms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"logo_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"scope" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"slug" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"reflection" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"completed_at" timestamp with time zone,
	"publication" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_rule_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"firm_id" uuid,
	"name" text NOT NULL,
	"asset_class" text,
	"phase_name" text DEFAULT '' NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_strategies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'strategy' NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"asset_classes" jsonb DEFAULT '["forex","crypto"]'::jsonb NOT NULL,
	"entry_rules" text DEFAULT '' NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeframe" text DEFAULT '' NOT NULL,
	"session" text DEFAULT '' NOT NULL,
	"reference_media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'mistake' NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_trade_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trade_id" uuid NOT NULL,
	"side" text NOT NULL,
	"executed_at" timestamp with time zone NOT NULL,
	"price" numeric(28, 10) NOT NULL,
	"quantity" numeric(28, 10) NOT NULL,
	"fee" numeric(28, 10) DEFAULT 0 NOT NULL,
	"note" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_trade_media" (
	"trade_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "tj_trade_media_trade_id_media_id_pk" PRIMARY KEY("trade_id","media_id")
);
--> statement-breakpoint
CREATE TABLE "tj_trade_strategies" (
	"trade_id" uuid NOT NULL,
	"strategy_id" uuid NOT NULL,
	CONSTRAINT "tj_trade_strategies_trade_id_strategy_id_pk" PRIMARY KEY("trade_id","strategy_id")
);
--> statement-breakpoint
CREATE TABLE "tj_trade_tags" (
	"trade_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "tj_trade_tags_trade_id_tag_id_pk" PRIMARY KEY("trade_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "tj_trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"asset_class" text NOT NULL,
	"account_id" uuid NOT NULL,
	"phase_id" uuid,
	"instrument_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"status" text DEFAULT 'closed' NOT NULL,
	"publication" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"trade_date" date NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"entry_price" numeric(28, 10) NOT NULL,
	"exit_price" numeric(28, 10),
	"stop_loss" numeric(28, 10),
	"take_profit" numeric(28, 10),
	"quantity" numeric(28, 10) NOT NULL,
	"initial_risk" numeric(28, 10),
	"risk_pct" numeric(28, 10),
	"risk_basis" text DEFAULT 'stop_loss' NOT NULL,
	"balance_at_entry" numeric(28, 10),
	"planned_rr" numeric(28, 10),
	"currency" text NOT NULL,
	"gross_pnl" numeric(28, 10),
	"commission" numeric(28, 10) DEFAULT 0 NOT NULL,
	"financing" numeric(28, 10) DEFAULT 0 NOT NULL,
	"other_costs" numeric(28, 10) DEFAULT 0 NOT NULL,
	"net_pnl" numeric(28, 10),
	"pnl_source" text DEFAULT 'calculated' NOT NULL,
	"realized_r" numeric(28, 10),
	"conversion" jsonb,
	"mae" numeric(28, 10),
	"mfe" numeric(28, 10),
	"session" text,
	"timeframe" text DEFAULT '' NOT NULL,
	"market_bias" text DEFAULT '' NOT NULL,
	"entry_model" text DEFAULT '' NOT NULL,
	"plan_followed" text,
	"followed_rules" boolean,
	"emotion_before" text DEFAULT '' NOT NULL,
	"emotion_during" text DEFAULT '' NOT NULL,
	"emotion_after" text DEFAULT '' NOT NULL,
	"execution_rating" integer,
	"discipline_rating" integer,
	"thesis" text DEFAULT '' NOT NULL,
	"entry_reason" text DEFAULT '' NOT NULL,
	"exit_reason" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"lesson" text DEFAULT '' NOT NULL,
	"private_notes" text DEFAULT '' NOT NULL,
	"import_batch_id" uuid,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tj_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"firm_id" uuid,
	"account_id" uuid,
	"phase_id" uuid,
	"kind" text NOT NULL,
	"amount" numeric(28, 10) NOT NULL,
	"currency" text NOT NULL,
	"occurred_on" date NOT NULL,
	"payout_split_pct" numeric(28, 10),
	"receipt_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "share_sessions" ADD CONSTRAINT "share_sessions_share_id_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_account_phases" ADD CONSTRAINT "tj_account_phases_account_id_tj_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."tj_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_account_snapshots" ADD CONSTRAINT "tj_account_snapshots_account_id_tj_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."tj_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_account_snapshots" ADD CONSTRAINT "tj_account_snapshots_phase_id_tj_account_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."tj_account_phases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_accounts" ADD CONSTRAINT "tj_accounts_firm_id_tj_prop_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."tj_prop_firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_crypto_details" ADD CONSTRAINT "tj_crypto_details_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_forex_details" ADD CONSTRAINT "tj_forex_details_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_import_batches" ADD CONSTRAINT "tj_import_batches_account_id_tj_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."tj_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_prop_firms" ADD CONSTRAINT "tj_prop_firms_logo_id_media_id_fk" FOREIGN KEY ("logo_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_rule_templates" ADD CONSTRAINT "tj_rule_templates_firm_id_tj_prop_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."tj_prop_firms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_executions" ADD CONSTRAINT "tj_trade_executions_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_media" ADD CONSTRAINT "tj_trade_media_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_media" ADD CONSTRAINT "tj_trade_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_strategies" ADD CONSTRAINT "tj_trade_strategies_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_strategies" ADD CONSTRAINT "tj_trade_strategies_strategy_id_tj_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."tj_strategies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_tags" ADD CONSTRAINT "tj_trade_tags_trade_id_tj_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."tj_trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trade_tags" ADD CONSTRAINT "tj_trade_tags_tag_id_tj_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tj_tags"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD CONSTRAINT "tj_trades_account_id_tj_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."tj_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD CONSTRAINT "tj_trades_phase_id_tj_account_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."tj_account_phases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD CONSTRAINT "tj_trades_instrument_id_tj_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."tj_instruments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD CONSTRAINT "tj_trades_import_batch_id_tj_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."tj_import_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_transactions" ADD CONSTRAINT "tj_transactions_firm_id_tj_prop_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."tj_prop_firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_transactions" ADD CONSTRAINT "tj_transactions_account_id_tj_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."tj_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_transactions" ADD CONSTRAINT "tj_transactions_phase_id_tj_account_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."tj_account_phases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tj_transactions" ADD CONSTRAINT "tj_transactions_receipt_id_media_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_attempts_identifier_idx" ON "access_attempts" USING btree ("identifier","created_at");--> statement-breakpoint
CREATE INDEX "access_attempts_ip_idx" ON "access_attempts" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "activity_log_created_idx" ON "activity_log" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "media_storage_key_key" ON "media" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "media_created_idx" ON "media" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "media_status_idx" ON "media" USING btree ("status");--> statement-breakpoint
CREATE INDEX "owner_sessions_expires_idx" ON "owner_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "share_sessions_share_idx" ON "share_sessions" USING btree ("share_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shares_public_id_key" ON "shares" USING btree ("public_id");--> statement-breakpoint
CREATE INDEX "shares_resource_idx" ON "shares" USING btree ("resource_type","resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_account_phases_position_key" ON "tj_account_phases" USING btree ("account_id","position");--> statement-breakpoint
CREATE INDEX "tj_account_snapshots_account_idx" ON "tj_account_snapshots" USING btree ("account_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_accounts_slug_key" ON "tj_accounts" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "tj_accounts_asset_idx" ON "tj_accounts" USING btree ("asset_class","status");--> statement-breakpoint
CREATE INDEX "tj_accounts_firm_idx" ON "tj_accounts" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_daily_journals_day_key" ON "tj_daily_journals" USING btree ("asset_class","journal_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_fx_rates_key" ON "tj_fx_rates" USING btree ("from_currency","to_currency","as_of");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_instruments_symbol_key" ON "tj_instruments" USING btree ("asset_class","symbol","market_type");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_prop_firms_slug_key" ON "tj_prop_firms" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_reviews_period_key" ON "tj_reviews" USING btree ("kind","scope","period_start");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_reviews_slug_key" ON "tj_reviews" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "tj_rule_templates_firm_idx" ON "tj_rule_templates" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_strategies_slug_key" ON "tj_strategies" USING btree ("kind","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_tags_slug_key" ON "tj_tags" USING btree ("kind","slug");--> statement-breakpoint
CREATE INDEX "tj_trade_executions_trade_idx" ON "tj_trade_executions" USING btree ("trade_id","executed_at");--> statement-breakpoint
CREATE INDEX "tj_trade_strategies_strategy_idx" ON "tj_trade_strategies" USING btree ("strategy_id");--> statement-breakpoint
CREATE INDEX "tj_trade_tags_tag_idx" ON "tj_trade_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_trades_slug_key" ON "tj_trades" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "tj_trades_external_key" ON "tj_trades" USING btree ("account_id","external_id") WHERE external_id is not null;--> statement-breakpoint
CREATE INDEX "tj_trades_asset_date_idx" ON "tj_trades" USING btree ("asset_class","trade_date");--> statement-breakpoint
CREATE INDEX "tj_trades_account_date_idx" ON "tj_trades" USING btree ("account_id","trade_date");--> statement-breakpoint
CREATE INDEX "tj_trades_phase_idx" ON "tj_trades" USING btree ("phase_id");--> statement-breakpoint
CREATE INDEX "tj_trades_publication_idx" ON "tj_trades" USING btree ("publication","asset_class","trade_date");--> statement-breakpoint
CREATE INDEX "tj_transactions_date_idx" ON "tj_transactions" USING btree ("occurred_on");--> statement-breakpoint
CREATE INDEX "tj_transactions_account_idx" ON "tj_transactions" USING btree ("account_id");