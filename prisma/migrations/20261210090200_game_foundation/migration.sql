-- CreateEnum
CREATE TYPE "GameStatus" AS ENUM ('TRADES_OPEN', 'GAME_LOCKED', 'SUBS_OPEN');

-- CreateEnum
CREATE TYPE "AvailabilityStatus" AS ENUM ('READY', 'EXPECTED', 'GAME_TIME', 'QUESTIONABLE', 'UNCERTAIN', 'DOUBTFUL', 'OUT');

-- CreateEnum
CREATE TYPE "GamePosition" AS ENUM ('G', 'F', 'C', 'HC');

-- CreateEnum
CREATE TYPE "RoundStatus" AS ENUM ('UPCOMING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TurnStatus" AS ENUM ('UPCOMING', 'LOCKED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- Role becomes ADMIN / USER (STAFF removed). Stop if any STAFF user exists rather than guessing a new role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users" WHERE "role"::text = 'STAFF') THEN
    RAISE EXCEPTION 'users with role STAFF exist: change them to ADMIN first (Role no longer has STAFF)';
  END IF;
END $$;

-- AlterEnum
BEGIN;
CREATE TYPE "Role_new" AS ENUM ('ADMIN', 'USER');
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "role" TYPE "Role_new" USING ("role"::text::"Role_new");
ALTER TYPE "Role" RENAME TO "Role_old";
ALTER TYPE "Role_new" RENAME TO "Role";
DROP TYPE "Role_old";
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'USER';
COMMIT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country_code" TEXT,
ADD COLUMN     "date_of_birth" DATE,
ADD COLUMN     "email_verified_at" TIMESTAMP(3),
ADD COLUMN     "favourite_team_code" TEXT,
ADD COLUMN     "first_name" TEXT,
ADD COLUMN     "last_name" TEXT,
ADD COLUMN     "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "terms_accepted_at" TIMESTAMP(3),
ALTER COLUMN "role" SET DEFAULT 'USER';

-- CreateTable
CREATE TABLE "game_settings" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "season_code" TEXT NOT NULL,
    "current_round_id" INTEGER,
    "current_turn_id" INTEGER,
    "status" "GameStatus" NOT NULL DEFAULT 'TRADES_OPEN',
    "status_changed_at" TIMESTAMP(3),
    "subs_per_round" INTEGER NOT NULL DEFAULT 4,
    "trades_per_round" INTEGER NOT NULL DEFAULT 4,
    "max_per_club" INTEGER NOT NULL DEFAULT 4,
    "budget" DECIMAL(4,1) NOT NULL DEFAULT 100.0,
    "late_join_per_round" DECIMAL(4,1) NOT NULL DEFAULT 0.3,
    "sponsor_text" TEXT,
    "sponsor_url" TEXT,
    "injury_scraper_enabled" BOOLEAN NOT NULL DEFAULT false,
    "injury_scraper_minutes" INTEGER NOT NULL DEFAULT 60,
    "updated_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "game_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rounds" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "season_code" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "unlimited_subs" BOOLEAN NOT NULL DEFAULT false,
    "unlimited_trades" BOOLEAN NOT NULL DEFAULT false,
    "status" "RoundStatus" NOT NULL DEFAULT 'UPCOMING',
    "completed_at" TIMESTAMP(3),
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "turns" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "round_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "game_date" DATE NOT NULL,
    "lock_at" TIMESTAMPTZ(6),
    "status" "TurnStatus" NOT NULL DEFAULT 'UPCOMING',
    "completed_at" TIMESTAMP(3),
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "turn_games" (
    "game_code" TEXT NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "turn_id" INTEGER NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "turn_games_pkey" PRIMARY KEY ("game_code")
);

-- CreateTable
CREATE TABLE "players" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "season_code" TEXT NOT NULL,
    "player_code" TEXT NOT NULL,
    "team_code" TEXT NOT NULL,
    "position" "GamePosition" NOT NULL,
    "initial_value" DECIMAL(4,1),
    "price" DECIMAL(4,1),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "availability_status" "AvailabilityStatus" NOT NULL DEFAULT 'READY',
    "availability_updated_at" TIMESTAMP(3),
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" SERIAL NOT NULL,
    "type" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "result" JSONB,
    "error" TEXT,
    "created_by" INTEGER,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "news" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "body" TEXT NOT NULL,
    "image_url" TEXT,
    "published_at" TIMESTAMP(3),
    "author_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "news_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prizes" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "rank_from" INTEGER NOT NULL,
    "rank_to" INTEGER NOT NULL,
    "image_url" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "season_code" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prizes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "game_settings_competition_key" ON "game_settings"("competition");

-- CreateIndex
CREATE UNIQUE INDEX "rounds_competition_season_code_number_key" ON "rounds"("competition", "season_code", "number");

-- CreateIndex
CREATE UNIQUE INDEX "turns_round_id_number_key" ON "turns"("round_id", "number");

-- CreateIndex
CREATE INDEX "turn_games_turn_id_idx" ON "turn_games"("turn_id");

-- CreateIndex
CREATE INDEX "players_team_code_idx" ON "players"("team_code");

-- CreateIndex
CREATE UNIQUE INDEX "players_competition_season_code_player_code_key" ON "players"("competition", "season_code", "player_code");

-- CreateIndex
CREATE INDEX "jobs_type_created_at_idx" ON "jobs"("type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_one_running_per_type" ON "jobs"("type") WHERE (status = 'RUNNING');

-- CreateIndex
CREATE UNIQUE INDEX "news_slug_key" ON "news"("slug");

-- CreateIndex
CREATE INDEX "prizes_season_code_sort_order_idx" ON "prizes"("season_code", "sort_order");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_favourite_team_code_fkey" FOREIGN KEY ("favourite_team_code") REFERENCES "elg_teams"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_settings" ADD CONSTRAINT "game_settings_current_round_id_fkey" FOREIGN KEY ("current_round_id") REFERENCES "rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_settings" ADD CONSTRAINT "game_settings_current_turn_id_fkey" FOREIGN KEY ("current_turn_id") REFERENCES "turns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "turns" ADD CONSTRAINT "turns_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "turn_games" ADD CONSTRAINT "turn_games_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "turns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "turn_games" ADD CONSTRAINT "turn_games_game_code_fkey" FOREIGN KEY ("game_code") REFERENCES "elg_games"("game_code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_player_code_fkey" FOREIGN KEY ("player_code") REFERENCES "elg_players"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_team_code_fkey" FOREIGN KEY ("team_code") REFERENCES "elg_teams"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "news" ADD CONSTRAINT "news_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
