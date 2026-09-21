ALTER TABLE "matches" ADD COLUMN "initial_fen" text DEFAULT 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' NOT NULL;--> statement-breakpoint
CREATE INDEX "matches_completed_idx" ON "matches" USING btree ("completed_at","id");--> statement-breakpoint
CREATE INDEX "rating_profiles_pool_rating_idx" ON "rating_profiles" USING btree ("pool","rating","user_id");