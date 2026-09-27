CREATE TABLE "cloud_bot_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"label" text NOT NULL,
	"language" text NOT NULL,
	"checksum" text NOT NULL,
	"object_key" text NOT NULL,
	"source_bytes" integer NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"auto_rivalry" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_bot_versions_language_check" CHECK ("cloud_bot_versions"."language" IN ('javascript', 'python')),
	CONSTRAINT "cloud_bot_versions_size_check" CHECK ("cloud_bot_versions"."source_bytes" BETWEEN 1 AND 32768),
	CONSTRAINT "cloud_bot_versions_checksum_check" CHECK ("cloud_bot_versions"."checksum" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "cloud_bot_versions_label_check" CHECK (length("cloud_bot_versions"."label") BETWEEN 1 AND 64)
);
--> statement-breakpoint
ALTER TABLE "cloud_bot_versions" ADD CONSTRAINT "cloud_bot_versions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cloud_bot_versions_owner_created_idx" ON "cloud_bot_versions" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_bot_versions_one_enabled_idx" ON "cloud_bot_versions" USING btree ("owner_id") WHERE "cloud_bot_versions"."enabled" = true;