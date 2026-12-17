-- Phase 7: injury scraper data and the availability source.
-- Hand-written (Chris reviews it before it is applied), written to match prisma/schema.prisma exactly
-- (checked with a drift check after applying). No change to the stats tables: the Stats payload reads the
-- raw box scores (elg_player_game_stats + elg_games).

-- CreateEnum: who sets a game player's availability.
CREATE TYPE "AvailabilitySource" AS ENUM ('SCRAPER', 'ADMIN');

-- AlterTable: every existing player starts with the scraper (a status set in the panel before now is
-- not marked; Chris sets those again by hand if they should stick).
ALTER TABLE "players" ADD COLUMN "availability_source" "AvailabilitySource" NOT NULL DEFAULT 'SCRAPER';

-- AlterTable: the injury run's state (the switch and interval already exist).
ALTER TABLE "game_settings" ADD COLUMN "injury_last_run_at" TIMESTAMPTZ(6),
ADD COLUMN "injury_error" TEXT,
ADD COLUMN "injury_source_updated_at" TIMESTAMPTZ(6);

-- CreateTable: the latest report, replaced as a whole by each good run.
CREATE TABLE "injury_reports" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "season_code" TEXT NOT NULL,
    "team_name" TEXT NOT NULL,
    "team_code" TEXT,
    "position_text" TEXT,
    "player_name" TEXT NOT NULL,
    "status" "AvailabilityStatus" NOT NULL,
    "status_text" TEXT NOT NULL,
    "round_text" TEXT,
    "comments" TEXT,
    "player_id" INTEGER,
    "scraped_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "injury_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable: report names matched by hand.
CREATE TABLE "injury_aliases" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "team_code" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "player_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "injury_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "injury_reports_competition_season_code_idx" ON "injury_reports"("competition", "season_code");

-- CreateIndex
CREATE INDEX "injury_reports_player_id_idx" ON "injury_reports"("player_id");

-- CreateIndex
CREATE INDEX "injury_aliases_player_id_idx" ON "injury_aliases"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "injury_aliases_competition_team_code_name_key_key" ON "injury_aliases"("competition", "team_code", "name_key");

-- AddForeignKey
ALTER TABLE "injury_reports" ADD CONSTRAINT "injury_reports_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "injury_aliases" ADD CONSTRAINT "injury_aliases_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;
