-- The popularity of a game player (the share of saved teams that hold him, 0-100), stored instead of counted on every
-- opening of the player pop-up. Filled by src/game/popularity.ts: every hour, after each lock, and by the panel's
-- Refresh now; popularity_at is its last run (empty: the next tick counts at once).
ALTER TABLE "players" ADD COLUMN "picked_pct" SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE "game_settings" ADD COLUMN "popularity_at" TIMESTAMPTZ(6);
