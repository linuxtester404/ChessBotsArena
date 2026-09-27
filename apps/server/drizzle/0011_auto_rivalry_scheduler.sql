CREATE TABLE "auto_rivalry_state" (
	"cloud_bot_version_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scheduled_in_window" integer DEFAULT 0 NOT NULL,
	"next_eligible_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"lease_token" text,
	"lease_until" timestamp with time zone,
	"active_match_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_rivalry_state_counts_check" CHECK ("auto_rivalry_state"."scheduled_in_window" >= 0 AND "auto_rivalry_state"."failure_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "auto_rivalry_state" ADD CONSTRAINT "auto_rivalry_state_cloud_bot_version_id_cloud_bot_versions_id_fk" FOREIGN KEY ("cloud_bot_version_id") REFERENCES "public"."cloud_bot_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_rivalry_state" ADD CONSTRAINT "auto_rivalry_state_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_rivalry_state" ADD CONSTRAINT "auto_rivalry_state_active_match_id_matches_id_fk" FOREIGN KEY ("active_match_id") REFERENCES "public"."matches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auto_rivalry_state_eligible_idx" ON "auto_rivalry_state" USING btree ("next_eligible_at","lease_until");--> statement-breakpoint
CREATE INDEX "auto_rivalry_state_owner_idx" ON "auto_rivalry_state" USING btree ("owner_id");
--> statement-breakpoint
INSERT INTO "auto_rivalry_state" ("cloud_bot_version_id", "owner_id")
SELECT "id", "owner_id" FROM "cloud_bot_versions"
ON CONFLICT ("cloud_bot_version_id") DO NOTHING;
