-- Hand-written. The way back from this migration while f27_old still exists: the old table with its JSON lineups, the old
-- functions, and the migration no longer counted as applied. Prisma never runs this file. One transaction, like the
-- migration: all of it or nothing.
--
-- Only with the server stopped, and only before the first new lock: a lineup or a score written since then is not in the
-- old table, so the script stops. After that, repair forwards (the view userteam_turn_slots has everything).
--   npx prisma db execute --file prisma/migrations/20261231120000_compact_lineups/down.sql
-- Then start the server on the code before this migration.

SET LOCAL lock_timeout = '10s';
SET LOCAL work_mem = '256MB';
SET LOCAL jit = off;

-- 1. Nothing new may be lost.
DO $check$
DECLARE
  v_new bigint;
BEGIN
  IF to_regclass('f27_old.userteam_turns') IS NULL THEN
    RAISE EXCEPTION 'compact_lineups: there is no f27_old.userteam_turns to go back to. Nothing was changed.';
  END IF;
  SELECT count(*) INTO v_new
    FROM userteam_turns n
    LEFT JOIN f27_old.userteam_turns o ON o.userteam_id = n.userteam_id AND o.turn_id = n.turn_id
   WHERE o.userteam_id IS NULL OR (o.score, o.scored_at, o.created_at) IS DISTINCT FROM (n.score, n.scored_at, n.created_at);
  IF v_new > 0 THEN
    RAISE EXCEPTION 'compact_lineups: % lineups were stored or scored after the migration. Nothing was changed.', v_new;
  END IF;
END
$check$;

-- 2. Lineups deleted since then (a deleted team, a Reset) stay deleted; the foreign keys would refuse some of them.
DELETE FROM f27_old.userteam_turns o
 WHERE NOT EXISTS (SELECT 1 FROM userteam_turns n WHERE n.userteam_id = o.userteam_id AND n.turn_id = o.turn_id);

-- 3. The old table comes back.
DROP VIEW "userteam_turn_slots";
DROP TABLE "userteam_turns";
ALTER TABLE f27_old.userteam_turns SET SCHEMA public;
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_userteam_id_fkey" FOREIGN KEY ("userteam_id") REFERENCES "userteams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "turns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
DROP SCHEMA f27_old;

-- 4. The three functions as in engine_speed.
CREATE OR REPLACE FUNCTION f27_store_lineups(p_turn_id integer, p_after integer, p_limit integer, OUT last_id integer, OUT stored integer)
LANGUAGE plpgsql SET work_mem = '64MB' SET jit = off SET enable_nestloop = off SET plan_cache_mode = force_custom_plan AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_round rounds%ROWTYPE;
BEGIN
  stored := 0;
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_store_lineups: turn % not found', p_turn_id;
  END IF;
  IF v_turn.status <> 'LOCKED' THEN
    RETURN;
  END IF;
  SELECT * INTO v_round FROM rounds WHERE id = v_turn.round_id;

  -- The slots are written as text and read as jsonb once: much cheaper than building 11 objects per team.
  WITH missing AS MATERIALIZED (
    SELECT u.id, u.captain_player_id, u.formation, u.bank
      FROM userteams u
     WHERE u.id > p_after
       AND u.competition = v_round.competition
       AND u.season_code = v_round.season_code
       AND u.first_saved_at IS NOT NULL
       AND u.deactivated_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM userteam_turns ut WHERE ut.turn_id = p_turn_id AND ut.userteam_id = u.id)
     ORDER BY u.id
     LIMIT p_limit
  ), slots AS (
    SELECT us.userteam_id,
           ('[' || string_agg('{"slot":' || us.slot || ',"position":"' || us.position::text || '","role":"' || us.role::text
                              || '","playerId":' || us.player_id || '}', ',' ORDER BY us.slot) || ']')::jsonb AS slots,
           count(*) AS n
      FROM userteam_slots us
     WHERE us.userteam_id BETWEEN (SELECT min(id) FROM missing) AND (SELECT max(id) FROM missing) -- an index range
     GROUP BY us.userteam_id
  ), turn_rows AS (
    INSERT INTO userteam_turns (userteam_id, turn_id, lineup)
    SELECT m.id, p_turn_id,
           jsonb_build_object('slots', s.slots, 'captainPlayerId', m.captain_player_id, 'formation', m.formation, 'bank', m.bank)
      FROM missing m
      JOIN slots s ON s.userteam_id = m.id
     WHERE s.n = 11
    ON CONFLICT (userteam_id, turn_id) DO NOTHING
    RETURNING userteam_id, lineup
  ), round_rows AS (
    -- Same shape as the Phase 5 Round base: { slots, captainPlayerId, bank }.
    INSERT INTO userteam_rounds (userteam_id, round_id, base, trades_used, created_at, updated_at)
    SELECT t.userteam_id, v_round.id, t.lineup - 'formation', 0, f27_utc_now(), f27_utc_now()
      FROM turn_rows t
    ON CONFLICT (userteam_id, round_id) DO NOTHING
  )
  SELECT (SELECT max(id) FROM missing), (SELECT count(*) FROM turn_rows) INTO last_id, stored;

  -- Lineups added to a finished lock (a completion that found some missing): their earlier points are due again.
  IF stored > 0 AND v_turn.lineups_at IS NOT NULL THEN
    UPDATE turns SET lineups_at = NULL WHERE id = p_turn_id;
  END IF;
END
$fn$;

CREATE OR REPLACE FUNCTION f27_rescore_round(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql SET work_mem = '64MB' SET jit = off SET enable_nestloop = off AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_earlier integer[];
  v_count integer;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_rescore_round: turn % not found', p_turn_id;
  END IF;
  SELECT array_agg(id) INTO v_earlier
    FROM turns WHERE round_id = v_turn.round_id AND number < v_turn.number AND status = 'COMPLETED';
  IF v_earlier IS NULL THEN
    RETURN 0;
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
    SELECT l.userteam_id, pp.turn_id,
           sum(round(pp.base_score * CASE
                 WHEN l.role = 'BENCH' THEN 0.5
                 WHEN l.role = 'STARTER' AND l.player_id = l.captain_id AND pp.outcome <> 'POSTPONED' THEN 2
                 ELSE 1
               END, 1)) AS score
      FROM lineup l
      JOIN players_performance pp ON pp.player_id = l.player_id AND pp.turn_id = ANY (v_earlier)
     GROUP BY l.userteam_id, pp.turn_id
  ), changed AS MATERIALIZED (
    SELECT ut.userteam_id, ut.turn_id, coalesce(p.score, 0) AS score
      FROM userteam_turns ut
      JOIN userteam_turns latest ON latest.turn_id = p_turn_id AND latest.userteam_id = ut.userteam_id
      LEFT JOIN points p ON p.userteam_id = ut.userteam_id AND p.turn_id = ut.turn_id
     WHERE ut.turn_id = ANY (v_earlier) AND ut.score IS DISTINCT FROM coalesce(p.score, 0)
  )
  UPDATE userteam_turns ut
     SET score = changed.score, scored_at = now()
    FROM changed
   WHERE ut.userteam_id = changed.userteam_id AND ut.turn_id = changed.turn_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    PERFORM f27_rank(v_turn.round_id, false);
  END IF;
  RETURN v_count;
END
$fn$;

CREATE OR REPLACE FUNCTION f27_turn_userteam_scores(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql SET work_mem = '64MB' SET jit = off SET enable_nestloop = off AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_count integer;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id;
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

  IF EXISTS (SELECT 1 FROM turns WHERE round_id = v_turn.round_id AND number > v_turn.number) THEN
    PERFORM f27_rank(v_turn.round_id, false);
  END IF;
  RETURN v_count;
END
$fn$;

-- 5. Prisma sees the migration as not applied, so it can run again. (The test database has no such table.)
DO $history$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public._prisma_migrations WHERE migration_name = '20261231120000_compact_lineups';
  END IF;
END
$history$;
