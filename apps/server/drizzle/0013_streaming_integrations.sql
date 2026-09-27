CREATE TABLE "pending_streaming_oauth" (
	"state_digest" text PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"verifier_ciphertext" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pending_streaming_oauth_provider_check" CHECK ("pending_streaming_oauth"."provider" IN ('twitch', 'kick'))
);
--> statement-breakpoint
CREATE TABLE "streaming_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_user_id" text NOT NULL,
	"display_name" text NOT NULL,
	"encrypted_tokens" text NOT NULL,
	"connected_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "streaming_connections_provider_check" CHECK ("streaming_connections"."provider" IN ('twitch', 'kick')),
	CONSTRAINT "streaming_connections_encrypted_tokens_check" CHECK (length("streaming_connections"."encrypted_tokens") <= 24576)
);
--> statement-breakpoint
ALTER TABLE "pending_streaming_oauth" ADD CONSTRAINT "pending_streaming_oauth_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "streaming_connections" ADD CONSTRAINT "streaming_connections_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pending_streaming_oauth_expiry_idx" ON "pending_streaming_oauth" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "streaming_connections_owner_provider_idx" ON "streaming_connections" USING btree ("owner_id","provider");