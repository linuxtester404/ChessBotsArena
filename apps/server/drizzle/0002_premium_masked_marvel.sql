CREATE TABLE "pending_recoveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"new_login_id_digest" text NOT NULL,
	"new_recovery_key_digest" text NOT NULL,
	"continuation_token_digest" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pending_recoveries" ADD CONSTRAINT "pending_recoveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pending_recoveries_user_id_idx" ON "pending_recoveries" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pending_recoveries_continuation_token_digest_idx" ON "pending_recoveries" USING btree ("continuation_token_digest");--> statement-breakpoint
CREATE INDEX "pending_recoveries_expires_at_idx" ON "pending_recoveries" USING btree ("expires_at");