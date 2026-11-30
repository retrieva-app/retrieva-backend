ALTER TABLE "arrangements" ADD COLUMN "contract_reference" text;--> statement-breakpoint
ALTER TABLE "arrangements" ADD COLUMN "contract_start_date" date;--> statement-breakpoint
ALTER TABLE "arrangements" ADD COLUMN "contract_end_date" date;--> statement-breakpoint
ALTER TABLE "arrangements" ADD COLUMN "notice_period_days" numeric(6, 0);--> statement-breakpoint
ALTER TABLE "arrangements" ADD COLUMN "provider_notice_period_days" numeric(6, 0);--> statement-breakpoint
ALTER TABLE "arrangements" ADD COLUMN "governing_law_country" text;