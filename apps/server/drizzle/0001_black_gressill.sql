CREATE TABLE "auth_rate_limits" (
	"scope" text NOT NULL,
	"key_digest" text NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "auth_rate_limits_scope_key_digest_pk" PRIMARY KEY("scope","key_digest")
);
--> statement-breakpoint
CREATE TABLE "pending_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"login_id_digest" text NOT NULL,
	"recovery_key_digest" text NOT NULL,
	"continuation_token_digest" text NOT NULL,
	"credentials_acknowledged_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pending_registrations_continuation_token_digest_idx" ON "pending_registrations" USING btree ("continuation_token_digest");--> statement-breakpoint
CREATE INDEX "pending_registrations_expires_at_idx" ON "pending_registrations" USING btree ("expires_at");