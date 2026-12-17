-- Phase 7: points scored in overtime per game, so the standings can leave them out of PTS+, PTS− and the point
-- differences as euroleague.net does. Hand-written to match prisma/schema.prisma (checked with a drift check).
-- Existing rows start at 0; the next sync fills every played game from the v2 games list (partials.extraPeriods).

-- AlterTable
ALTER TABLE "elg_games" ADD COLUMN "home_ot_points" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "away_ot_points" INTEGER NOT NULL DEFAULT 0;
