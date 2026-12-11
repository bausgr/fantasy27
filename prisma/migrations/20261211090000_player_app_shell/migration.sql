-- Phase 4 (player app shell): contact messages and editable page text (the Rules page).
-- Hand-written in Prisma's style; check with `prisma migrate diff` after applying.

-- CreateEnum
CREATE TYPE "ContactTopic" AS ENUM ('RULES', 'ACCOUNT', 'SCORE_OR_PRICE', 'PRIZES', 'OTHER');

-- CreateEnum
CREATE TYPE "ContactStatus" AS ENUM ('NEW', 'HANDLED');

-- CreateTable
CREATE TABLE "contact_messages" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "topic" "ContactTopic" NOT NULL,
    "message" TEXT NOT NULL,
    "status" "ContactStatus" NOT NULL DEFAULT 'NEW',
    "handled_at" TIMESTAMP(3),
    "handled_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_sections" (
    "id" SERIAL NOT NULL,
    "page" TEXT NOT NULL,
    "anchor" TEXT NOT NULL,
    "heading" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "updated_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_sections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contact_messages_status_created_at_idx" ON "contact_messages"("status", "created_at");

-- CreateIndex
CREATE INDEX "content_sections_page_sort_order_idx" ON "content_sections"("page", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "content_sections_page_anchor_key" ON "content_sections"("page", "anchor");

-- AddForeignKey
ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_handled_by_fkey" FOREIGN KEY ("handled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_sections" ADD CONSTRAINT "content_sections_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: the Rules page's starting text (from the approved mockup). {tokens} are filled in from the game settings;
-- the PIR table, the coach table and the availability legend are drawn by the app under their sections.
INSERT INTO "content_sections" ("page", "anchor", "heading", "body", "sort_order", "updated_at") VALUES
('rules', 'play', 'How to play', $t$Classic mode is all against all. Build up to 2 teams, each with {budget} credits. Any player can be in any number of teams. Your players score with their real EuroLeague stats, and your teams compete in the Global League.$t$, 1, CURRENT_TIMESTAMP),
('rules', 'squad', 'Your squad', $t$Each team has 10 players and a head coach: 4 guards, 4 forwards and 2 centers. A formation picks the starting five (guards-forwards-centers).

- Formations: {formations}.
- The 6th man can play any position and scores full points.
- The other 4 players are the bench and score half points.
- At most {maxPerClub} players from the same EuroLeague club (the coach does not count).
- Selling a player leaves his slot empty where it is; nothing moves around.$t$, 2, CURRENT_TIMESTAMP),
('rules', 'scoring', 'Player scoring', $t$The base score is the player's performance index rating (PIR), regular time and overtime. The table below lists every action.

Then, in this order:

- Team win: +10% of the score's size (18 becomes 19.8; −3 becomes −2.7).
- Captain (starting five only): ×2. Bench: ×0.5. Starters, the 6th man and the coach count 100%.
- Each player's final score is rounded to 1 decimal.

Example: your captain has 18 PIR and his team wins. 18 + 1.8 = 19.8, then ×2 = 39.6.$t$, 3, CURRENT_TIMESTAMP),
('rules', 'coach', 'Coach scoring', $t$The coach scores on his team's result, even if he is absent or ejected. The table below shows the points.$t$, 4, CURRENT_TIMESTAMP),
('rules', 'turns', 'Rounds, Turns and locking', $t$A Round is split into Turns: each Turn is one game day (T1, T2, sometimes T3). The game has three states:

- Trades open: between Rounds. Buy, sell, substitute, pick your captain and formation.
- Game locked: from the first tip-off of each game day until that Turn's scores are verified. No changes at all.
- Substitutions open: between Turns of the same Round. Swap court and bench, change captain and formation. No trades.

The countdown at the top shows when the next lock starts. Scores update live every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment.$t$, 5, CURRENT_TIMESTAMP),
('rules', 'subs', 'Substitutions', $t$You can make {subsPerRound} substitutions per Round between Turns; some Rounds have unlimited substitutions. One swap between court and bench counts as 1 substitution. A player moved to the bench scores half points. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.$t$, 6, CURRENT_TIMESTAMP),
('rules', 'trades', 'Trades', $t$The market opens between Rounds. You can sell up to {tradesPerRound} players per Round and buy new ones; the coach counts as one of the {tradesPerRound}. Trades are unlimited in the Play-in, Playoffs and Final Four, and in announced windows during the regular season.

Changed your mind? Reset (↺ next to the court) puts back the team you had at the end of the last Round and gives your trades back.$t$, 7, CURRENT_TIMESTAMP),
('rules', 'prices', 'Prices', $t$Player prices change after every Round with their score and their starting value: with the same score, a cheaper player gains more. Your team's value changes with them, and so does your buying power.$t$, 8, CURRENT_TIMESTAMP),
('rules', 'availability', 'Availability', $t$Bars show each player's status from the latest injury report.$t$, 9, CURRENT_TIMESTAMP),
('rules', 'late', 'Joining late', $t$Teams created after the season started get {budget} + {lateJoinPerRound} credits for every Round played. They start with the average team score, added at the end of the Round. Players picked during a Round do not score in that Round.$t$, 10, CURRENT_TIMESTAMP),
('rules', 'moved', 'Postponed games', $t$Games moved between two Rounds still count. Games moved while a Round is in progress give the players involved (and their coach) their season average at the end of Turn 1. A captain on an awarded average is not doubled; a captain in a cancelled game keeps the double.$t$, 11, CURRENT_TIMESTAMP);
