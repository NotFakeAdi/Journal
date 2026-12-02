ALTER TABLE "tj_trades" ADD COLUMN "entry_models" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD COLUMN "analysis_timeframes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD COLUMN "confluences" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tj_trades" ADD COLUMN "size_input" jsonb;--> statement-breakpoint
-- Backfill: existing single entry models become one-item lists.
UPDATE "tj_trades" SET "entry_models" = jsonb_build_array("entry_model") WHERE "entry_model" <> '' AND "entry_models" = '[]'::jsonb;
