ALTER TABLE "matches" ADD COLUMN "origin" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "white_cloud_version_id" uuid;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "black_cloud_version_id" uuid;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_origin_check" CHECK ("matches"."origin" IN ('manual', 'auto-rivalry'));--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_cloud_origin_check" CHECK (("matches"."origin" = 'manual' AND "matches"."white_cloud_version_id" IS NULL AND "matches"."black_cloud_version_id" IS NULL) OR ("matches"."origin" = 'auto-rivalry' AND "matches"."white_cloud_version_id" IS NOT NULL AND "matches"."black_cloud_version_id" IS NOT NULL));