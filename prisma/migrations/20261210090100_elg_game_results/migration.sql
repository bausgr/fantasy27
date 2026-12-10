-- AlterTable
ALTER TABLE "elg_games" ADD COLUMN     "away_score" INTEGER,
ADD COLUMN     "game_status" TEXT,
ADD COLUMN     "home_score" INTEGER,
ADD COLUMN     "local_time_zone" INTEGER,
ADD COLUMN     "overtimes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tip_off_at" TIMESTAMPTZ(6);
