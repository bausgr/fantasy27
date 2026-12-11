-- Phase 5: userteams (a player's fantasy teams), their slots and their state per Round.
-- Also drops the substitutions limit (Chris, 2026-12-11: substitutions are free and unlimited).
-- Hand-checked: generated with `prisma migrate diff`, plus the CHECK on the bank (Prisma's schema can't express it).
-- CreateEnum
CREATE TYPE "SlotRole" AS ENUM ('STARTER', 'SIXTH', 'BENCH', 'COACH');

-- AlterTable
ALTER TABLE "game_settings" DROP COLUMN "subs_per_round";

-- AlterTable
ALTER TABLE "rounds" DROP COLUMN "unlimited_subs";

-- CreateTable
CREATE TABLE "userteams" (
    "id" SERIAL NOT NULL,
    "competition" TEXT NOT NULL DEFAULT 'E',
    "season_code" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "team_number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "favourite_team_code" TEXT,
    "budget" DECIMAL(4,1) NOT NULL,
    "bank" DECIMAL(4,1) NOT NULL,
    "formation" TEXT NOT NULL DEFAULT '2-2-1',
    "captain_player_id" INTEGER,
    "joined_round_id" INTEGER,
    "first_saved_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "userteams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "userteam_slots" (
    "userteam_id" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "position" "GamePosition" NOT NULL,
    "role" "SlotRole" NOT NULL,
    "player_id" INTEGER NOT NULL,
    "price" DECIMAL(4,1) NOT NULL,

    CONSTRAINT "userteam_slots_pkey" PRIMARY KEY ("userteam_id","slot")
);

-- CreateTable
CREATE TABLE "userteam_rounds" (
    "userteam_id" INTEGER NOT NULL,
    "round_id" INTEGER NOT NULL,
    "base" JSONB NOT NULL,
    "trades_used" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "userteam_rounds_pkey" PRIMARY KEY ("userteam_id","round_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "userteams_user_id_competition_season_code_team_number_key" ON "userteams"("user_id", "competition", "season_code", "team_number");

-- CreateIndex
CREATE UNIQUE INDEX "userteams_competition_season_code_name_key_key" ON "userteams"("competition", "season_code", "name_key");

-- CreateIndex
CREATE INDEX "userteam_slots_player_id_idx" ON "userteam_slots"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "userteam_slots_userteam_id_player_id_key" ON "userteam_slots"("userteam_id", "player_id");

-- CreateIndex
CREATE INDEX "userteam_rounds_round_id_idx" ON "userteam_rounds"("round_id");

-- AddForeignKey
ALTER TABLE "userteams" ADD CONSTRAINT "userteams_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteams" ADD CONSTRAINT "userteams_favourite_team_code_fkey" FOREIGN KEY ("favourite_team_code") REFERENCES "elg_teams"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteams" ADD CONSTRAINT "userteams_joined_round_id_fkey" FOREIGN KEY ("joined_round_id") REFERENCES "rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_slots" ADD CONSTRAINT "userteam_slots_userteam_id_fkey" FOREIGN KEY ("userteam_id") REFERENCES "userteams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_slots" ADD CONSTRAINT "userteam_slots_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_rounds" ADD CONSTRAINT "userteam_rounds_userteam_id_fkey" FOREIGN KEY ("userteam_id") REFERENCES "userteams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_rounds" ADD CONSTRAINT "userteam_rounds_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The bank never goes below 0 (Chris, 2026-12-11).
ALTER TABLE "userteams" ADD CONSTRAINT "userteams_bank_not_negative" CHECK ("bank" >= 0);

-- Data: the Rules text for the new rules. Each section changes only if it still has the text the
-- player_app_shell migration seeded (an admin's edit is left alone).
UPDATE "content_sections" SET "body" = $t$A Round is split into Turns: each Turn is one game day (T1, T2, sometimes T3). The game has three states:

- Trades open: between Rounds. Buy, sell, swap court and bench, pick your captain and formation.
- Game locked: from the first tip-off of each game day until that Turn's scores are verified. No changes at all.
- Substitutions open: between Turns of the same Round. Swap court and bench, change captain and formation, as often as you like. No trades.

The countdown at the top shows when the next lock starts. Scores update live every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'turns' AND "body" = $t$A Round is split into Turns: each Turn is one game day (T1, T2, sometimes T3). The game has three states:

- Trades open: between Rounds. Buy, sell, substitute, pick your captain and formation.
- Game locked: from the first tip-off of each game day until that Turn's scores are verified. No changes at all.
- Substitutions open: between Turns of the same Round. Swap court and bench, change captain and formation. No trades.

The countdown at the top shows when the next lock starts. Scores update live every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment.$t$;

UPDATE "content_sections" SET "body" = $t$Substitutions are free and unlimited. Swap a starter with a player of the same position, or make any bench player your 6th man; change the formation to change the shape of the starting five. Between Turns, only players who haven't played yet in this Round can be moved. A player moved to the bench scores half points. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'subs' AND "body" = $t$You can make {subsPerRound} substitutions per Round between Turns; some Rounds have unlimited substitutions. One swap between court and bench counts as 1 substitution. A player moved to the bench scores half points. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.$t$;

UPDATE "content_sections" SET "body" = $t$The market opens between Rounds. You can bring in up to {tradesPerRound} new players per Round; the coach counts as one of the {tradesPerRound}. Each new player you buy is one trade. Selling counts nothing, but a team must be complete to be saved, so every sale needs a buy; buying back a player you had at the start of the Round is free. A new team has unlimited trades in the Round it is created. Trades are unlimited in the Play-in, Playoffs and Final Four, and in announced windows during the regular season.

Changed your mind? Reset (↺ next to the court) puts back the team you had at the start of the Round and gives your trades back.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'trades' AND "body" = $t$The market opens between Rounds. You can sell up to {tradesPerRound} players per Round and buy new ones; the coach counts as one of the {tradesPerRound}. Trades are unlimited in the Play-in, Playoffs and Final Four, and in announced windows during the regular season.

Changed your mind? Reset (↺ next to the court) puts back the team you had at the end of the last Round and gives your trades back.$t$;

UPDATE "content_sections" SET "body" = $t$Teams created after the season started get {budget} + {lateJoinPerRound} credits for every Round played. You pick your players while trades are open, and the team counts from that Round. It starts with the average team score, added at the end of the Round.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'late' AND "body" = $t$Teams created after the season started get {budget} + {lateJoinPerRound} credits for every Round played. They start with the average team score, added at the end of the Round. Players picked during a Round do not score in that Round.$t$;
