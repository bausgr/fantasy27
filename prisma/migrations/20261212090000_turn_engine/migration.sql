-- Phase 6: the Turn/Round engine.
-- Hand-written (Chris reviews it before it is applied). Part 1 is the schema change, written to match
-- prisma/schema.prisma exactly (checked with a drift check after applying). Part 2 is the Rules text.
-- Part 3 is the engine: PL/pgSQL functions called by the server's jobs (Prisma doesn't track functions).
-- Needs PostgreSQL 12+ (ALTER TYPE ... ADD VALUE inside the migration's transaction).

-- =============================================================================================
-- Part 1: schema
-- =============================================================================================

-- AlterEnum: the fourth status, between the lock and the next Turn.
ALTER TYPE "GameStatus" ADD VALUE 'CHECK_LIVE_SCORES' AFTER 'GAME_LOCKED';

-- CreateEnum
CREATE TYPE "GameOutcome" AS ENUM ('PLAYED', 'POSTPONED', 'CANCELLED');

-- AlterTable: Round reminders (opt-in, off by default).
ALTER TABLE "users" ADD COLUMN "round_reminders" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable: live scores settings.
ALTER TABLE "game_settings" ADD COLUMN "live_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "live_poll_minutes" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN "live_grace_minutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN "last_live_poll_at" TIMESTAMPTZ(6),
ADD COLUMN "live_error" TEXT;

-- AlterTable: how each game counts, and when it was final.
ALTER TABLE "turn_games" ADD COLUMN "outcome" "GameOutcome" NOT NULL DEFAULT 'PLAYED',
ADD COLUMN "final_at" TIMESTAMPTZ(6),
ADD COLUMN "stats_final_at" TIMESTAMPTZ(6);

-- AlterTable: the Round a mid-season player was added in (the New players page).
ALTER TABLE "players" ADD COLUMN "added_round_id" INTEGER;

-- AlterTable: season score and Global League rank.
ALTER TABLE "userteams" ADD COLUMN "season_score" DECIMAL(7,1) NOT NULL DEFAULT 0,
ADD COLUMN "global_rank" INTEGER;

-- AlterTable: slot prices only copied players.price; prices are read from players from now on.
ALTER TABLE "userteam_slots" DROP COLUMN "price";

-- AlterTable: Round score and rank.
ALTER TABLE "userteam_rounds" ADD COLUMN "score" DECIMAL(6,1),
ADD COLUMN "rank" INTEGER,
ADD COLUMN "final" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: live game headers, insert-only.
CREATE TABLE "elg_live_games" (
    "id" BIGSERIAL NOT NULL,
    "game_code" TEXT NOT NULL,
    "fetched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "home_score" INTEGER,
    "away_score" INTEGER,
    "game_status" TEXT,
    "overtimes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "elg_live_games_pkey" PRIMARY KEY ("id")
);

-- CreateTable: live stat lines, insert-only.
CREATE TABLE "elg_live_stats" (
    "id" BIGSERIAL NOT NULL,
    "game_code" TEXT NOT NULL,
    "player_code" TEXT NOT NULL,
    "team_code" TEXT NOT NULL,
    "is_home" BOOLEAN NOT NULL,
    "fetched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "time_played" INTEGER NOT NULL,
    "valuation" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "total_rebounds" INTEGER NOT NULL,
    "assistances" INTEGER NOT NULL,
    "steals" INTEGER NOT NULL,
    "blocks_favour" INTEGER NOT NULL,
    "fouls_received" INTEGER NOT NULL,
    "turnovers" INTEGER NOT NULL,
    "blocks_against" INTEGER NOT NULL,
    "fouls_commited" INTEGER NOT NULL,
    "field_goals_made_2" INTEGER NOT NULL,
    "field_goals_attempted_2" INTEGER NOT NULL,
    "field_goals_made_3" INTEGER NOT NULL,
    "field_goals_attempted_3" INTEGER NOT NULL,
    "free_throws_made" INTEGER NOT NULL,
    "free_throws_attempted" INTEGER NOT NULL,

    CONSTRAINT "elg_live_stats_pkey" PRIMARY KEY ("id")
);

-- CreateTable: one game player's result in one game of a completed Turn.
CREATE TABLE "players_performance" (
    "game_code" TEXT NOT NULL,
    "player_id" INTEGER NOT NULL,
    "turn_id" INTEGER NOT NULL,
    "round_id" INTEGER NOT NULL,
    "season_code" TEXT NOT NULL,
    "team_code" TEXT NOT NULL,
    "outcome" "GameOutcome" NOT NULL,
    "is_home" BOOLEAN NOT NULL,
    "dnp" BOOLEAN NOT NULL DEFAULT false,
    "won" BOOLEAN,
    "time_played" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "total_rebounds" INTEGER NOT NULL DEFAULT 0,
    "assistances" INTEGER NOT NULL DEFAULT 0,
    "steals" INTEGER NOT NULL DEFAULT 0,
    "blocks_favour" INTEGER NOT NULL DEFAULT 0,
    "fouls_received" INTEGER NOT NULL DEFAULT 0,
    "turnovers" INTEGER NOT NULL DEFAULT 0,
    "blocks_against" INTEGER NOT NULL DEFAULT 0,
    "fouls_commited" INTEGER NOT NULL DEFAULT 0,
    "field_goals_made_2" INTEGER NOT NULL DEFAULT 0,
    "field_goals_attempted_2" INTEGER NOT NULL DEFAULT 0,
    "field_goals_made_3" INTEGER NOT NULL DEFAULT 0,
    "field_goals_attempted_3" INTEGER NOT NULL DEFAULT 0,
    "free_throws_made" INTEGER NOT NULL DEFAULT 0,
    "free_throws_attempted" INTEGER NOT NULL DEFAULT 0,
    "pir" INTEGER,
    "base_score" DECIMAL(5,1) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_performance_pkey" PRIMARY KEY ("game_code","player_id")
);

-- CreateTable: one game player's Round (score, averages, price change).
CREATE TABLE "players_statistics" (
    "player_id" INTEGER NOT NULL,
    "round_id" INTEGER NOT NULL,
    "season_code" TEXT NOT NULL,
    "games" INTEGER NOT NULL DEFAULT 0,
    "round_score" DECIMAL(6,1) NOT NULL DEFAULT 0,
    "avg_last3" DECIMAL(5,1),
    "avg_last5" DECIMAL(5,1),
    "avg_last10" DECIMAL(5,1),
    "season_total" DECIMAL(7,1) NOT NULL DEFAULT 0,
    "season_avg" DECIMAL(5,1),
    "price_before" DECIMAL(4,1),
    "price_after" DECIMAL(4,1),
    "price_change" DECIMAL(4,1),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_statistics_pkey" PRIMARY KEY ("player_id","round_id")
);

-- CreateTable: a userteam's lineup at a Turn's lock, and its Turn score.
CREATE TABLE "userteam_turns" (
    "userteam_id" INTEGER NOT NULL,
    "turn_id" INTEGER NOT NULL,
    "lineup" JSONB NOT NULL,
    "score" DECIMAL(6,1),
    "scored_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "userteam_turns_pkey" PRIMARY KEY ("userteam_id","turn_id")
);

-- CreateTable: Round reminders sent (one per user and Round).
CREATE TABLE "round_reminders_log" (
    "round_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "round_reminders_log_pkey" PRIMARY KEY ("round_id","user_id")
);

-- CreateIndex
CREATE INDEX "elg_live_games_game_code_fetched_at_idx" ON "elg_live_games"("game_code", "fetched_at");

-- CreateIndex
CREATE INDEX "elg_live_stats_game_code_fetched_at_idx" ON "elg_live_stats"("game_code", "fetched_at");

-- CreateIndex
CREATE INDEX "players_added_round_id_idx" ON "players"("added_round_id");

-- CreateIndex
CREATE INDEX "players_performance_turn_id_idx" ON "players_performance"("turn_id");

-- CreateIndex
CREATE INDEX "players_performance_round_id_idx" ON "players_performance"("round_id");

-- CreateIndex
CREATE INDEX "players_performance_player_id_idx" ON "players_performance"("player_id");

-- CreateIndex
CREATE INDEX "players_statistics_round_id_idx" ON "players_statistics"("round_id");

-- CreateIndex
CREATE INDEX "userteams_competition_season_code_global_rank_idx" ON "userteams"("competition", "season_code", "global_rank");

-- DropIndex
DROP INDEX "userteam_rounds_round_id_idx";

-- CreateIndex
CREATE INDEX "userteam_rounds_round_id_rank_idx" ON "userteam_rounds"("round_id", "rank");

-- CreateIndex
CREATE INDEX "userteam_turns_turn_id_idx" ON "userteam_turns"("turn_id");

-- CreateIndex
CREATE INDEX "round_reminders_log_user_id_idx" ON "round_reminders_log"("user_id");

-- AddForeignKey
ALTER TABLE "elg_live_games" ADD CONSTRAINT "elg_live_games_game_code_fkey" FOREIGN KEY ("game_code") REFERENCES "elg_games"("game_code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elg_live_stats" ADD CONSTRAINT "elg_live_stats_game_code_fkey" FOREIGN KEY ("game_code") REFERENCES "elg_games"("game_code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_added_round_id_fkey" FOREIGN KEY ("added_round_id") REFERENCES "rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey: scored history is never deleted by a cascade (deleting a scored game, player, Turn or Round fails).
ALTER TABLE "players_performance" ADD CONSTRAINT "players_performance_game_code_fkey" FOREIGN KEY ("game_code") REFERENCES "elg_games"("game_code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players_performance" ADD CONSTRAINT "players_performance_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players_performance" ADD CONSTRAINT "players_performance_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "turns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players_performance" ADD CONSTRAINT "players_performance_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players_statistics" ADD CONSTRAINT "players_statistics_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players_statistics" ADD CONSTRAINT "players_statistics_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_userteam_id_fkey" FOREIGN KEY ("userteam_id") REFERENCES "userteams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "turns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "round_reminders_log" ADD CONSTRAINT "round_reminders_log_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "round_reminders_log" ADD CONSTRAINT "round_reminders_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================================
-- Part 2: Rules text. Each section changes only if it still has the text an earlier migration wrote
-- (an admin's edit is left alone).
-- =============================================================================================

UPDATE "content_sections" SET "body" = $t$A Round is split into Turns: each Turn is one game day (T1, T2, sometimes T3). The game has four states:

- Trades open: between Rounds. Buy, sell, swap court and bench, pick your captain and formation.
- Game locked: from the first tip-off of a Turn until its last game ends. No changes at all; scores update live.
- Check live scores: the Turn's games are over and the final stats are being checked. Still no changes.
- Substitutions open: between Turns of the same Round. Swap court and bench, change captain and formation, as often as you like. No trades.

The countdown at the top shows when the next lock starts. Live scores update every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment. Points and rankings become official when the Turn is completed.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'turns' AND "body" = $t$A Round is split into Turns: each Turn is one game day (T1, T2, sometimes T3). The game has three states:

- Trades open: between Rounds. Buy, sell, swap court and bench, pick your captain and formation.
- Game locked: from the first tip-off of each game day until that Turn's scores are verified. No changes at all.
- Substitutions open: between Turns of the same Round. Swap court and bench, change captain and formation, as often as you like. No trades.

The countdown at the top shows when the next lock starts. Scores update live every 5 minutes; during a game the +10% win bonus goes to the team that is leading at that moment.$t$;

UPDATE "content_sections" SET "body" = $t$Teams created after the season started get {budget} + {lateJoinPerRound} credits for every Round played. You can create a team while trades are open; it counts from that Round and starts from 0 points.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'late' AND "body" = $t$Teams created after the season started get {budget} + {lateJoinPerRound} credits for every Round played. You pick your players while trades are open, and the team counts from that Round. It starts with the average team score, added at the end of the Round.$t$;

UPDATE "content_sections" SET "body" = $t$Player and coach prices change after every Round with their score and their price: with the same score, a cheaper player gains more. A player whose club played but who didn't play loses 0.1. Nothing changes for a postponed or cancelled game, and no change takes a price below 4.0. Your team's value changes with them, and so does your buying power.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'prices' AND "body" = $t$Player prices change after every Round with their score and their starting value: with the same score, a cheaper player gains more. Your team's value changes with them, and so does your buying power.$t$;

-- =============================================================================================
-- Part 3: the engine. Every function runs inside the caller's transaction, so one call of
-- f27_complete_turn either applies everything or nothing.
-- Timestamps: TIMESTAMP(3) columns hold UTC (as Prisma writes them), TIMESTAMPTZ columns take now().
-- =============================================================================================

-- The current instant as a UTC TIMESTAMP(3), for the created_at/updated_at style columns.
CREATE OR REPLACE FUNCTION f27_utc_now() RETURNS timestamp
LANGUAGE sql STABLE AS $fn$
  SELECT (now() AT TIME ZONE 'UTC')::timestamp(3)
$fn$;

-- Coach score from his club's result: win +10 (1–10 or overtime), +20 (11–20), +25 (21+);
-- loss −5 (1–10 or overtime), −10 (11–20), −20 (21+). 0 without a result (missing score or a tie).
CREATE OR REPLACE FUNCTION f27_coach_score(p_own integer, p_opp integer, p_overtimes integer) RETURNS integer
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  v_margin integer;
BEGIN
  IF p_own IS NULL OR p_opp IS NULL OR p_own = p_opp THEN
    RETURN 0;
  END IF;
  v_margin := abs(p_own - p_opp);
  IF p_own > p_opp THEN
    RETURN CASE WHEN coalesce(p_overtimes, 0) > 0 OR v_margin <= 10 THEN 10 WHEN v_margin <= 20 THEN 20 ELSE 25 END;
  END IF;
  RETURN CASE WHEN coalesce(p_overtimes, 0) > 0 OR v_margin <= 10 THEN -5 WHEN v_margin <= 20 THEN -10 ELSE -20 END;
END
$fn$;

-- Placeholder price formula (until Chris's own), returns the new price.
--   p_price        current price (null: no price yet, nothing changes)
--   p_avg          average score per game he played this Round, PLAYED games only (null if none)
--   p_games        games he played this Round, PLAYED games only (DNP not counted)
--   p_club_played  his club had at least one PLAYED game this Round
--   p_is_coach     head coach
-- Player who played: clamp(round1((avg − price) / 10), −1.0, +1.0). DNP (club played, he didn't): −0.1.
-- Coach: clamp(round1(avg / 50), −0.5, +0.5). No PLAYED game for his club: no change.
-- A change never takes a price below 4.0; a price already below 4.0 isn't raised by the floor.
CREATE OR REPLACE FUNCTION f27_price_change(p_price numeric, p_avg numeric, p_games integer, p_club_played boolean, p_is_coach boolean)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  v_delta numeric;
BEGIN
  IF p_price IS NULL OR NOT coalesce(p_club_played, false) THEN
    RETURN p_price;
  END IF;
  IF p_is_coach THEN
    v_delta := greatest(-0.5, least(0.5, round(coalesce(p_avg, 0) / 50, 1)));
  ELSIF coalesce(p_games, 0) = 0 THEN
    v_delta := -0.1;
  ELSE
    v_delta := greatest(-1.0, least(1.0, round((p_avg - p_price) / 10, 1)));
  END IF;
  RETURN greatest(p_price + v_delta, least(p_price, 4.0));
END
$fn$;

-- Lock a Turn (idempotent; the ticker calls it at lock_at, completion calls it again to be sure):
-- Turn → LOCKED, its Round → IN_PROGRESS, the game status → GAME_LOCKED (only if this is the current Turn and
-- the status is still open), a lineup snapshot of every saved userteam (kept if one exists already), and a
-- userteam_rounds row for teams that have none in this Round yet (Phase 5 creates it at the first save).
-- Returns the number of new snapshots.
CREATE OR REPLACE FUNCTION f27_lock_turn(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_round rounds%ROWTYPE;
  v_count integer;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_lock_turn: turn % not found', p_turn_id;
  END IF;
  SELECT * INTO v_round FROM rounds WHERE id = v_turn.round_id FOR UPDATE;

  UPDATE turns SET status = 'LOCKED', updated_at = f27_utc_now() WHERE id = p_turn_id AND status = 'UPCOMING';
  UPDATE rounds SET status = 'IN_PROGRESS', updated_at = f27_utc_now() WHERE id = v_round.id AND status = 'UPCOMING';
  UPDATE game_settings
     SET status = 'GAME_LOCKED', status_changed_at = f27_utc_now(), updated_at = f27_utc_now()
   WHERE competition = v_round.competition AND current_turn_id = p_turn_id AND status IN ('TRADES_OPEN', 'SUBS_OPEN');

  INSERT INTO userteam_turns (userteam_id, turn_id, lineup)
  SELECT u.id, p_turn_id,
         jsonb_build_object('slots', s.slots, 'captainPlayerId', u.captain_player_id, 'formation', u.formation, 'bank', u.bank)
    FROM userteams u
    JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('slot', us.slot, 'position', us.position, 'role', us.role, 'playerId', us.player_id)
                       ORDER BY us.slot) AS slots,
             count(*) AS n
        FROM userteam_slots us
       WHERE us.userteam_id = u.id
    ) s ON true
   WHERE u.competition = v_round.competition
     AND u.season_code = v_round.season_code
     AND u.first_saved_at IS NOT NULL
     AND s.n = 11
  ON CONFLICT (userteam_id, turn_id) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- Same shape as the Phase 5 Round base: { slots, captainPlayerId, bank }.
  INSERT INTO userteam_rounds (userteam_id, round_id, base, trades_used, created_at, updated_at)
  SELECT ut.userteam_id, v_round.id, ut.lineup - 'formation', 0, f27_utc_now(), f27_utc_now()
    FROM userteam_turns ut
   WHERE ut.turn_id = p_turn_id
  ON CONFLICT (userteam_id, round_id) DO NOTHING;

  RETURN v_count;
END
$fn$;

-- Player performances of one Turn, from the final elg_ stats (re-runnable: the Turn's rows are rewritten).
-- PLAYED game: every active game player of both clubs, plus anyone with a stat line for one of them.
--   Player with minutes: PIR, + 10% of |PIR| if his club won, rounded to 1 decimal.
--   Player without a stat line or minutes: DNP, 0.
--   Head coach: f27_coach_score from the club's result (also when absent).
-- POSTPONED or CANCELLED game: every active game player and coach of both clubs gets his season average
-- (PLAYED games he played before this Turn, rounded to 1 decimal; 0 if none).
-- Returns the number of rows written.
CREATE OR REPLACE FUNCTION f27_turn_performances(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  v_round rounds%ROWTYPE;
  v_count integer;
BEGIN
  SELECT r.* INTO v_round FROM turns t JOIN rounds r ON r.id = t.round_id WHERE t.id = p_turn_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_turn_performances: turn % not found', p_turn_id;
  END IF;

  DELETE FROM players_performance WHERE turn_id = p_turn_id;

  INSERT INTO players_performance (
    game_code, player_id, turn_id, round_id, season_code, team_code, outcome, is_home, dnp, won,
    time_played, points, total_rebounds, assistances, steals, blocks_favour, fouls_received, turnovers,
    blocks_against, fouls_commited, field_goals_made_2, field_goals_attempted_2, field_goals_made_3,
    field_goals_attempted_3, free_throws_made, free_throws_attempted, pir, base_score)
  WITH side AS (
    SELECT tg.game_code, tg.outcome, x.team_code, x.is_home, g.overtimes,
           CASE WHEN x.is_home THEN g.home_score ELSE g.away_score END AS own_score,
           CASE WHEN x.is_home THEN g.away_score ELSE g.home_score END AS opp_score
      FROM turn_games tg
      JOIN elg_games g ON g.game_code = tg.game_code
     CROSS JOIN LATERAL (VALUES (g.home_code, true), (g.away_code, false)) AS x(team_code, is_home)
     WHERE tg.turn_id = p_turn_id
  ), cand AS (
    SELECT side.game_code, side.team_code, p.id AS player_id
      FROM side
      JOIN players p ON p.competition = v_round.competition AND p.season_code = v_round.season_code
                    AND p.team_code = side.team_code AND p.active
    UNION
    SELECT side.game_code, side.team_code, p.id
      FROM side
      JOIN elg_player_game_stats s ON s.game_code = side.game_code AND s.team_code = side.team_code
      JOIN players p ON p.competition = v_round.competition AND p.season_code = v_round.season_code
                    AND p.player_code = s.player_code
     WHERE side.outcome = 'PLAYED'
  )
  SELECT c.game_code, c.player_id, p_turn_id, v_round.id, v_round.season_code, c.team_code, side.outcome, side.is_home,
         (side.outcome = 'PLAYED' AND p.position <> 'HC' AND played.pir IS NULL),
         res.won,
         coalesce(s.time_played, 0), coalesce(s.points, 0), coalesce(s.total_rebounds, 0), coalesce(s.assistances, 0),
         coalesce(s.steals, 0), coalesce(s.blocks_favour, 0), coalesce(s.fouls_received, 0), coalesce(s.turnovers, 0),
         coalesce(s.blocks_against, 0), coalesce(s.fouls_commited, 0), coalesce(s.field_goals_made_2, 0),
         coalesce(s.field_goals_attempted_2, 0), coalesce(s.field_goals_made_3, 0), coalesce(s.field_goals_attempted_3, 0),
         coalesce(s.free_throws_made, 0), coalesce(s.free_throws_attempted, 0),
         played.pir,
         CASE
           WHEN side.outcome <> 'PLAYED' THEN coalesce(aw.avg_score, 0)
           WHEN p.position = 'HC' THEN f27_coach_score(side.own_score, side.opp_score, side.overtimes)
           WHEN played.pir IS NULL THEN 0
           ELSE round(played.pir + CASE WHEN res.won THEN 0.1 * abs(played.pir) ELSE 0 END, 1)
         END
    FROM cand c
    JOIN side ON side.game_code = c.game_code AND side.team_code = c.team_code
    JOIN players p ON p.id = c.player_id
    LEFT JOIN elg_player_game_stats s
           ON side.outcome = 'PLAYED' AND p.position <> 'HC' AND s.game_code = c.game_code AND s.player_code = p.player_code
    LEFT JOIN LATERAL (
      SELECT s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
             - s.turnovers - s.blocks_against - s.fouls_commited
             - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3)
             - (s.free_throws_attempted - s.free_throws_made) AS pir
       WHERE s.time_played > 0
    ) played ON true
    CROSS JOIN LATERAL (
      SELECT CASE WHEN side.outcome = 'PLAYED' AND side.own_score IS NOT NULL AND side.opp_score IS NOT NULL
                       AND side.own_score <> side.opp_score
                  THEN side.own_score > side.opp_score END AS won
    ) res
    LEFT JOIN LATERAL (
      SELECT round(avg(pp.base_score), 1) AS avg_score
        FROM players_performance pp
       WHERE pp.player_id = c.player_id AND pp.season_code = v_round.season_code
         AND pp.outcome = 'PLAYED' AND NOT pp.dnp
    ) aw ON side.outcome <> 'PLAYED';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$fn$;

-- Round scores and ranks, season totals and Global League ranks (after each completed Turn; p_final marks the
-- Round's rows final at Round completion). Order: ROW_NUMBER by score, then team value (bank + squad at
-- today's prices), then bank, then the team created first.
CREATE OR REPLACE FUNCTION f27_rank(p_round_id integer, p_final boolean) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  v_round rounds%ROWTYPE;
BEGIN
  SELECT * INTO v_round FROM rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_rank: round % not found', p_round_id;
  END IF;

  UPDATE userteam_rounds ur
     SET score = s.total, final = p_final, updated_at = f27_utc_now()
    FROM (SELECT ut.userteam_id, sum(ut.score) AS total
            FROM userteam_turns ut
            JOIN turns t ON t.id = ut.turn_id
           WHERE t.round_id = p_round_id AND ut.score IS NOT NULL
           GROUP BY ut.userteam_id) s
   WHERE ur.round_id = p_round_id AND ur.userteam_id = s.userteam_id;

  WITH team_value AS (
    SELECT u.id, u.bank + coalesce(sum(p.price), 0) AS value
      FROM userteams u
      LEFT JOIN userteam_slots us ON us.userteam_id = u.id
      LEFT JOIN players p ON p.id = us.player_id
     WHERE u.competition = v_round.competition AND u.season_code = v_round.season_code
     GROUP BY u.id, u.bank
  ), ranked AS (
    SELECT ur.userteam_id,
           row_number() OVER (ORDER BY ur.score DESC, tv.value DESC, u.bank DESC, u.id ASC) AS rn
      FROM userteam_rounds ur
      JOIN userteams u ON u.id = ur.userteam_id
      JOIN team_value tv ON tv.id = u.id
     WHERE ur.round_id = p_round_id AND ur.score IS NOT NULL
  )
  UPDATE userteam_rounds ur
     SET rank = ranked.rn
    FROM ranked
   WHERE ur.round_id = p_round_id AND ur.userteam_id = ranked.userteam_id;

  UPDATE userteams u
     SET season_score = coalesce(s.total, 0), updated_at = f27_utc_now()
    FROM (SELECT u2.id, sum(ur.score) AS total
            FROM userteams u2
            LEFT JOIN userteam_rounds ur ON ur.userteam_id = u2.id
           WHERE u2.competition = v_round.competition AND u2.season_code = v_round.season_code
           GROUP BY u2.id) s
   WHERE u.id = s.id AND u.season_score IS DISTINCT FROM coalesce(s.total, 0);

  WITH team_value AS (
    SELECT u.id, u.bank + coalesce(sum(p.price), 0) AS value
      FROM userteams u
      LEFT JOIN userteam_slots us ON us.userteam_id = u.id
      LEFT JOIN players p ON p.id = us.player_id
     WHERE u.competition = v_round.competition AND u.season_code = v_round.season_code
     GROUP BY u.id, u.bank
  ), ranked AS (
    SELECT u.id,
           row_number() OVER (ORDER BY u.season_score DESC, tv.value DESC, u.bank DESC, u.id ASC) AS rn
      FROM userteams u
      JOIN team_value tv ON tv.id = u.id
     WHERE u.competition = v_round.competition AND u.season_code = v_round.season_code
       AND u.first_saved_at IS NOT NULL
  )
  UPDATE userteams u
     SET global_rank = ranked.rn
    FROM ranked
   WHERE u.id = ranked.id AND u.global_rank IS DISTINCT FROM ranked.rn;
END
$fn$;

-- Turn scores of every lineup snapshot: captain ×2 (×1 on an awarded average for a POSTPONED game, ×2 kept on a
-- CANCELLED one), starters, 6th man and coach ×1, bench ×0.5; each player's points rounded to 1 decimal, then
-- added. A player scores in every game of this Turn his club played (usually one). Then the provisional
-- Round ranks and the Global League (f27_rank). Returns the number of teams scored.
CREATE OR REPLACE FUNCTION f27_turn_userteam_scores(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  v_round_id integer;
  v_count integer;
BEGIN
  SELECT round_id INTO v_round_id FROM turns WHERE id = p_turn_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_turn_userteam_scores: turn % not found', p_turn_id;
  END IF;

  WITH lineup AS (
    SELECT ut.userteam_id,
           (e ->> 'playerId')::integer AS player_id,
           e ->> 'role' AS role,
           (ut.lineup ->> 'captainPlayerId')::integer AS captain_id
      FROM userteam_turns ut
     CROSS JOIN LATERAL jsonb_array_elements(ut.lineup -> 'slots') AS e
     WHERE ut.turn_id = p_turn_id
  ), points AS (
    SELECT l.userteam_id,
           sum(round(pp.base_score * CASE
                 WHEN l.role = 'BENCH' THEN 0.5
                 WHEN l.role = 'STARTER' AND l.player_id = l.captain_id AND pp.outcome <> 'POSTPONED' THEN 2
                 ELSE 1
               END, 1)) AS score
      FROM lineup l
      JOIN players_performance pp ON pp.player_id = l.player_id AND pp.turn_id = p_turn_id
     GROUP BY l.userteam_id
  )
  UPDATE userteam_turns ut
     SET score = coalesce(points.score, 0), scored_at = now()
    FROM (SELECT userteam_id FROM userteam_turns WHERE turn_id = p_turn_id) teams
    LEFT JOIN points ON points.userteam_id = teams.userteam_id
   WHERE ut.turn_id = p_turn_id AND ut.userteam_id = teams.userteam_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  PERFORM f27_rank(v_round_id, false);
  RETURN v_count;
END
$fn$;

-- Round completion (called by f27_complete_turn after the Round's last Turn): final Round ranks, the Round's
-- players_statistics (scores, averages, prices) for every game player of the season, the new prices, the
-- Round → COMPLETED, then the next Round's T1 with trades open (or locked at once if its lock time has passed).
-- With no next Round the season is over: the status stays as it is. Returns the new status, or 'SEASON_OVER'.
CREATE OR REPLACE FUNCTION f27_complete_round(p_round_id integer) RETURNS text
LANGUAGE plpgsql AS $fn$
DECLARE
  v_round rounds%ROWTYPE;
  v_next rounds%ROWTYPE;
  v_first turns%ROWTYPE;
BEGIN
  SELECT * INTO v_round FROM rounds WHERE id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_complete_round: round % not found', p_round_id;
  END IF;
  IF v_round.status = 'COMPLETED' THEN
    RAISE EXCEPTION 'f27_complete_round: round % is already completed', p_round_id;
  END IF;
  IF EXISTS (SELECT 1 FROM turns WHERE round_id = p_round_id AND status <> 'COMPLETED') THEN
    RAISE EXCEPTION 'f27_complete_round: round % still has Turns that are not completed', p_round_id;
  END IF;

  -- Final ranks, at the prices the Round was played with.
  PERFORM f27_rank(p_round_id, true);

  -- Statistics and price changes.
  INSERT INTO players_statistics (player_id, round_id, season_code, games, round_score, price_before, price_after, price_change)
  SELECT x.id, v_round.id, v_round.season_code, x.games, x.round_score, x.price, x.new_price, x.new_price - x.price
    FROM (
      SELECT p.id, p.price,
             coalesce(a.games, 0) AS games,
             coalesce(a.round_score, 0) AS round_score,
             f27_price_change(p.price, a.played_avg, coalesce(a.played_games, 0)::integer,
                              coalesce(a.club_played, false), p.position = 'HC') AS new_price
        FROM players p
        LEFT JOIN (
          SELECT pp.player_id,
                 count(*) FILTER (WHERE NOT pp.dnp) AS games,
                 sum(pp.base_score) AS round_score,
                 count(*) FILTER (WHERE pp.outcome = 'PLAYED' AND NOT pp.dnp) AS played_games,
                 avg(pp.base_score) FILTER (WHERE pp.outcome = 'PLAYED' AND NOT pp.dnp) AS played_avg,
                 bool_or(pp.outcome = 'PLAYED') AS club_played
            FROM players_performance pp
           WHERE pp.round_id = v_round.id
           GROUP BY pp.player_id
        ) a ON a.player_id = p.id
       WHERE p.competition = v_round.competition AND p.season_code = v_round.season_code
    ) x;

  -- Averages over each player's Rounds with games (this one included), season total and per-game average.
  UPDATE players_statistics ps
     SET avg_last3 = h.a3, avg_last5 = h.a5, avg_last10 = h.a10, season_total = h.total, season_avg = h.per_game
    FROM (
      SELECT y.player_id,
             round(avg(y.round_score) FILTER (WHERE y.rn <= 3), 1) AS a3,
             round(avg(y.round_score) FILTER (WHERE y.rn <= 5), 1) AS a5,
             round(avg(y.round_score) FILTER (WHERE y.rn <= 10), 1) AS a10,
             sum(y.round_score) AS total,
             round(sum(y.round_score) / nullif(sum(y.games), 0), 1) AS per_game
        FROM (
          SELECT s.player_id, s.round_score, s.games,
                 CASE WHEN s.games > 0
                      THEN row_number() OVER (PARTITION BY s.player_id, s.games > 0 ORDER BY r.number DESC) END AS rn
            FROM players_statistics s
            JOIN rounds r ON r.id = s.round_id
           WHERE r.competition = v_round.competition AND r.season_code = v_round.season_code
             AND r.number <= v_round.number
        ) y
       GROUP BY y.player_id
    ) h
   WHERE ps.round_id = v_round.id AND ps.player_id = h.player_id;

  -- New prices. The engine changes locked rows too (locked only keeps the sync and build jobs away).
  UPDATE players p
     SET price = ps.price_after, updated_at = f27_utc_now()
    FROM players_statistics ps
   WHERE ps.round_id = v_round.id AND ps.player_id = p.id AND ps.price_after IS DISTINCT FROM p.price;

  UPDATE rounds SET status = 'COMPLETED', completed_at = f27_utc_now(), updated_at = f27_utc_now() WHERE id = v_round.id;

  SELECT * INTO v_next FROM rounds
   WHERE competition = v_round.competition AND season_code = v_round.season_code AND number > v_round.number
   ORDER BY number LIMIT 1;
  IF NOT FOUND THEN
    RETURN 'SEASON_OVER';
  END IF;
  SELECT * INTO v_first FROM turns WHERE round_id = v_next.id ORDER BY number LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_complete_round: the next round % has no Turns', v_next.id;
  END IF;

  UPDATE game_settings
     SET current_round_id = v_next.id, current_turn_id = v_first.id, status = 'TRADES_OPEN',
         status_changed_at = f27_utc_now(), updated_at = f27_utc_now()
   WHERE competition = v_round.competition;
  IF v_first.lock_at IS NOT NULL AND v_first.lock_at <= now() THEN
    PERFORM f27_lock_turn(v_first.id);
    RETURN 'GAME_LOCKED';
  END IF;
  RETURN 'TRADES_OPEN';
END
$fn$;

-- Turn completion, the one entry point the "Complete Turn" job calls. Refuses unless this is the current Turn,
-- the status is CHECK_LIVE_SCORES and every PLAYED game has its final stats. Then: lock snapshot (in case the
-- ticker missed it), performances, userteam scores and provisional ranks, the Turn → COMPLETED, and the next
-- Turn with substitutions open (locked at once if its lock time has passed), or, after the Round's last Turn,
-- Round completion. Returns the new status ('SUBS_OPEN', 'TRADES_OPEN', 'GAME_LOCKED' or 'SEASON_OVER').
CREATE OR REPLACE FUNCTION f27_complete_turn(p_turn_id integer) RETURNS text
LANGUAGE plpgsql AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_round rounds%ROWTYPE;
  v_settings game_settings%ROWTYPE;
  v_next turns%ROWTYPE;
  v_missing integer;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_complete_turn: turn % not found', p_turn_id;
  END IF;
  SELECT * INTO v_round FROM rounds WHERE id = v_turn.round_id;
  SELECT * INTO v_settings FROM game_settings WHERE competition = v_round.competition FOR UPDATE;
  IF v_settings.current_turn_id IS DISTINCT FROM p_turn_id OR v_settings.status <> 'CHECK_LIVE_SCORES' THEN
    RAISE EXCEPTION 'f27_complete_turn: turn % is not the current turn in Check live scores', p_turn_id;
  END IF;
  IF v_turn.status = 'COMPLETED' THEN
    RAISE EXCEPTION 'f27_complete_turn: turn % is already completed', p_turn_id;
  END IF;

  SELECT count(*) INTO v_missing
    FROM turn_games tg
    JOIN elg_games g ON g.game_code = tg.game_code
   WHERE tg.turn_id = p_turn_id AND tg.outcome = 'PLAYED' AND g.stats_synced_at IS NULL;
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'f27_complete_turn: % game(s) of turn % have no final stats yet', v_missing, p_turn_id;
  END IF;

  PERFORM f27_lock_turn(p_turn_id);
  PERFORM f27_turn_performances(p_turn_id);
  PERFORM f27_turn_userteam_scores(p_turn_id);
  UPDATE turns SET status = 'COMPLETED', completed_at = f27_utc_now(), updated_at = f27_utc_now() WHERE id = p_turn_id;

  SELECT * INTO v_next FROM turns WHERE round_id = v_round.id AND number > v_turn.number ORDER BY number LIMIT 1;
  IF NOT FOUND THEN
    RETURN f27_complete_round(v_round.id);
  END IF;

  UPDATE game_settings
     SET current_turn_id = v_next.id, status = 'SUBS_OPEN', status_changed_at = f27_utc_now(), updated_at = f27_utc_now()
   WHERE id = v_settings.id;
  IF v_next.lock_at IS NOT NULL AND v_next.lock_at <= now() THEN
    PERFORM f27_lock_turn(v_next.id);
    RETURN 'GAME_LOCKED';
  END IF;
  RETURN 'SUBS_OPEN';
END
$fn$;
