CREATE TABLE "early_access_signups" (
	"signup_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"interest" text NOT NULL,
	"referral_code" text NOT NULL,
	"referred_by_code" text,
	"status" text DEFAULT 'waiting' NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invited_at" timestamp with time zone,
	CONSTRAINT "early_access_signups_email_key" UNIQUE("email"),
	CONSTRAINT "early_access_signups_referral_code_key" UNIQUE("referral_code"),
	CONSTRAINT "early_access_signups_email_check" CHECK ("early_access_signups"."email" = lower(btrim("early_access_signups"."email")) AND char_length("early_access_signups"."email") BETWEEN 3 AND 254),
	CONSTRAINT "early_access_signups_interest_check" CHECK ("early_access_signups"."interest" IN ('job_seeker', 'student', 'university', 'other')),
	CONSTRAINT "early_access_signups_status_check" CHECK ("early_access_signups"."status" IN ('waiting', 'invited', 'joined')),
	CONSTRAINT "early_access_signups_referral_code_check" CHECK ("early_access_signups"."referral_code" ~ '^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$'),
	CONSTRAINT "early_access_signups_no_self_referral_check" CHECK ("early_access_signups"."referred_by_code" IS NULL OR "early_access_signups"."referred_by_code" <> "early_access_signups"."referral_code")
);
--> statement-breakpoint
ALTER TABLE "early_access_signups" ADD CONSTRAINT "early_access_signups_referred_by_fkey" FOREIGN KEY ("referred_by_code") REFERENCES "public"."early_access_signups"("referral_code") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "early_access_signups_referred_by_idx" ON "early_access_signups" USING btree ("referred_by_code");--> statement-breakpoint
CREATE INDEX "early_access_signups_status_created_idx" ON "early_access_signups" USING btree ("status","created_at");