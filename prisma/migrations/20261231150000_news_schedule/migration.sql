-- EuroLeague news by itself (src/engine/tick.ts starts src/news/run.ts): the switch and interval set on the panel's News
-- page, the last run (good or not) and its error. Off until an admin switches it on.
ALTER TABLE "game_settings"
  ADD COLUMN "news_fetch_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "news_fetch_minutes" INTEGER NOT NULL DEFAULT 240,
  ADD COLUMN "news_last_run_at" TIMESTAMPTZ(6),
  ADD COLUMN "news_error" TEXT;
