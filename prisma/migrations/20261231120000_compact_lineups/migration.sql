-- Hand-written. Every locked lineup as plain columns, one per slot (Chris, 2026-12-31), instead of JSON: the same
-- information in about a tenth of the space. Rows, Turns, scores, ranks, rules and userteam_rounds don't change.
--
-- The migration runs as one transaction (one script without BEGIN/COMMIT): it moves the old table to the schema f27_old,
-- copies every row into the new one, compares each copy with its JSON and stops if a single row differs, which undoes
-- everything. f27_old stays as the way back when there was anything to copy; it is dropped by hand later.
-- Run it with the server stopped: userteam_turns, userteams and turns are locked until the end (minutes on 4.8 million
-- rows), and a lock another connection holds for more than 10 seconds stops it. After any failure, before the next try:
--   npx prisma migrate resolve --rolled-back 20261231120000_compact_lineups
-- The way back once it is applied: down.sql in this folder.

SET LOCAL lock_timeout = '10s';
SET LOCAL work_mem = '256MB';
SET LOCAL maintenance_work_mem = '512MB';
SET LOCAL jit = off;

-- 1. The old table steps aside. Its foreign keys go, so it can't block a deleted team or Turn.
CREATE SCHEMA f27_old;
ALTER TABLE "userteam_turns" DROP CONSTRAINT "userteam_turns_userteam_id_fkey", DROP CONSTRAINT "userteam_turns_turn_id_fkey";
ALTER TABLE "userteam_turns" SET SCHEMA f27_old;

-- 2. The new one. The slot gives the position and the roles the formation, so neither is stored. Player ids have no
--    foreign key, as in the JSON: eleven of them would slow every lock down, and game players are never deleted.
CREATE TABLE "userteam_turns" (
    "userteam_id" INTEGER NOT NULL,
    "turn_id" INTEGER NOT NULL,
    "g1" INTEGER NOT NULL,
    "g2" INTEGER NOT NULL,
    "g3" INTEGER NOT NULL,
    "g4" INTEGER NOT NULL,
    "f1" INTEGER NOT NULL,
    "f2" INTEGER NOT NULL,
    "f3" INTEGER NOT NULL,
    "f4" INTEGER NOT NULL,
    "c1" INTEGER NOT NULL,
    "c2" INTEGER NOT NULL,
    "hc" INTEGER NOT NULL,
    -- Empty for a team without a captain, as in userteams: one such team must never stop everybody's lock.
    "captain_player_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scored_at" TIMESTAMPTZ(6),
    -- One letter per slot 1-11: S starter, 6 sixth man, B bench, C coach.
    "roles" TEXT NOT NULL,
    "bank" DECIMAL(4,1) NOT NULL,
    "score" DECIMAL(6,1),

    CONSTRAINT "userteam_turns_roles_check" CHECK ("roles" ~ '^[S6B]{10}C$')
);

INSERT INTO "userteam_turns" (userteam_id, turn_id, g1, g2, g3, g4, f1, f2, f3, f4, c1, c2, hc,
                              captain_player_id, created_at, scored_at, roles, bank, score)
SELECT o.userteam_id, o.turn_id,
       (o.lineup #>> '{slots,0,playerId}')::integer,
       (o.lineup #>> '{slots,1,playerId}')::integer,
       (o.lineup #>> '{slots,2,playerId}')::integer,
       (o.lineup #>> '{slots,3,playerId}')::integer,
       (o.lineup #>> '{slots,4,playerId}')::integer,
       (o.lineup #>> '{slots,5,playerId}')::integer,
       (o.lineup #>> '{slots,6,playerId}')::integer,
       (o.lineup #>> '{slots,7,playerId}')::integer,
       (o.lineup #>> '{slots,8,playerId}')::integer,
       (o.lineup #>> '{slots,9,playerId}')::integer,
       (o.lineup #>> '{slots,10,playerId}')::integer,
       (o.lineup ->> 'captainPlayerId')::integer, o.created_at, o.scored_at,
       concat(
         CASE o.lineup #>> '{slots,0,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,1,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,2,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,3,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,4,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,5,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,6,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,7,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,8,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,9,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END,
         CASE o.lineup #>> '{slots,10,role}' WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END),
       (o.lineup ->> 'bank')::numeric, o.score
  FROM f27_old.userteam_turns o
 ORDER BY o.turn_id, o.userteam_id;

-- 3. The same key, index and foreign keys as before.
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_pkey" PRIMARY KEY ("userteam_id","turn_id");
CREATE INDEX "userteam_turns_turn_id_idx" ON "userteam_turns"("turn_id");
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_userteam_id_fkey" FOREIGN KEY ("userteam_id") REFERENCES "userteams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "userteam_turns" ADD CONSTRAINT "userteam_turns_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "turns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ANALYZE "userteam_turns";

-- 4. Eleven rows per lineup: what SQL reads (the engine, the checks, the tests).
CREATE VIEW "userteam_turn_slots" AS
SELECT ut.userteam_id, ut.turn_id, s.slot, s.position,
       CASE substr(ut.roles, s.slot, 1) WHEN 'S' THEN 'STARTER' WHEN '6' THEN 'SIXTH' WHEN 'B' THEN 'BENCH' ELSE 'COACH' END AS role,
       s.player_id,
       coalesce(s.player_id = ut.captain_player_id, false) AS is_captain
  FROM userteam_turns ut
 CROSS JOIN LATERAL (VALUES (1, 'G', ut.g1), (2, 'G', ut.g2), (3, 'G', ut.g3), (4, 'G', ut.g4), (5, 'F', ut.f1),
                            (6, 'F', ut.f2), (7, 'F', ut.f3), (8, 'F', ut.f4), (9, 'C', ut.c1), (10, 'C', ut.c2), (11, 'HC', ut.hc)) AS s(slot, position, player_id);

-- 5. Every copy against its JSON: the whole object built again from the new columns, formation included, and the rest of
--    the row. One difference, or a row too many or too few, stops the migration.
DO $check$
DECLARE
  v_old bigint;
  v_new bigint;
  v_same bigint;
BEGIN
  SELECT count(*) INTO v_old FROM f27_old.userteam_turns;
  SELECT count(*) INTO v_new FROM userteam_turns;
  SELECT count(*) INTO v_same
    FROM f27_old.userteam_turns o
    JOIN userteam_turns n ON n.userteam_id = o.userteam_id AND n.turn_id = o.turn_id
   CROSS JOIN LATERAL (
     SELECT jsonb_agg(jsonb_build_object('slot', x.slot, 'position', x.position, 'role', x.role, 'playerId', x.player_id) ORDER BY x.slot) AS slots,
            concat_ws('-', count(*) FILTER (WHERE x.position = 'G' AND x.role = 'STARTER'),
                           count(*) FILTER (WHERE x.position = 'F' AND x.role = 'STARTER'),
                           count(*) FILTER (WHERE x.position = 'C' AND x.role = 'STARTER')) AS formation
       FROM (SELECT s.slot, s.position, s.player_id,
                    CASE substr(n.roles, s.slot, 1) WHEN 'S' THEN 'STARTER' WHEN '6' THEN 'SIXTH' WHEN 'B' THEN 'BENCH' ELSE 'COACH' END AS role
               FROM (VALUES (1, 'G', n.g1), (2, 'G', n.g2), (3, 'G', n.g3), (4, 'G', n.g4), (5, 'F', n.f1),
                            (6, 'F', n.f2), (7, 'F', n.f3), (8, 'F', n.f4), (9, 'C', n.c1), (10, 'C', n.c2), (11, 'HC', n.hc)) AS s(slot, position, player_id)) x
   ) back
   WHERE o.lineup = jsonb_build_object('slots', back.slots, 'captainPlayerId', n.captain_player_id, 'formation', back.formation, 'bank', n.bank)
     AND (o.score, o.scored_at, o.created_at) IS NOT DISTINCT FROM (n.score, n.scored_at, n.created_at);
  IF v_new <> v_old OR v_same <> v_old THEN
    RAISE EXCEPTION 'compact_lineups: % lineups before, % copied, % identical. Nothing was changed.', v_old, v_new, v_same;
  END IF;
END
$check$;

-- 6. The three functions that read or write lineups, otherwise as in engine_speed (their settings included).

-- Stores the lineup of the next p_limit saved full teams (id above p_after, by id; a NULL limit means all) that have
-- none for this locked Turn, and their Round row. last_id is where the next portion starts, NULL when no team is left.
-- A deactivated team gets no lineup. The row lock on the Turn makes two servers take turns, and a completed Turn is
-- left alone.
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

  -- The slots as columns for the Turn, and as JSON for the Round base (written as text and read as jsonb once: much
  -- cheaper than building 11 objects per team).
  WITH missing AS MATERIALIZED (
    SELECT u.id, u.captain_player_id, u.bank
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
           max(us.player_id) FILTER (WHERE us.slot = 1) AS g1,
           max(us.player_id) FILTER (WHERE us.slot = 2) AS g2,
           max(us.player_id) FILTER (WHERE us.slot = 3) AS g3,
           max(us.player_id) FILTER (WHERE us.slot = 4) AS g4,
           max(us.player_id) FILTER (WHERE us.slot = 5) AS f1,
           max(us.player_id) FILTER (WHERE us.slot = 6) AS f2,
           max(us.player_id) FILTER (WHERE us.slot = 7) AS f3,
           max(us.player_id) FILTER (WHERE us.slot = 8) AS f4,
           max(us.player_id) FILTER (WHERE us.slot = 9) AS c1,
           max(us.player_id) FILTER (WHERE us.slot = 10) AS c2,
           max(us.player_id) FILTER (WHERE us.slot = 11) AS hc,
           string_agg(CASE us.role WHEN 'STARTER' THEN 'S' WHEN 'SIXTH' THEN '6' WHEN 'BENCH' THEN 'B' WHEN 'COACH' THEN 'C' END, '' ORDER BY us.slot) AS roles,
           count(*) AS n
      FROM userteam_slots us
     WHERE us.userteam_id BETWEEN (SELECT min(id) FROM missing) AND (SELECT max(id) FROM missing) -- an index range
     GROUP BY us.userteam_id
  ), turn_rows AS (
    INSERT INTO userteam_turns (userteam_id, turn_id, g1, g2, g3, g4, f1, f2, f3, f4, c1, c2, hc,
                                captain_player_id, roles, bank)
    SELECT m.id, p_turn_id, s.g1, s.g2, s.g3, s.g4, s.f1, s.f2, s.f3, s.f4, s.c1, s.c2, s.hc,
           m.captain_player_id, s.roles, m.bank
      FROM missing m
      JOIN slots s ON s.userteam_id = m.id
     WHERE s.n = 11
    ON CONFLICT (userteam_id, turn_id) DO NOTHING
    RETURNING userteam_id
  ), round_rows AS (
    -- Same shape as the Phase 5 Round base: { slots, captainPlayerId, bank }.
    INSERT INTO userteam_rounds (userteam_id, round_id, base, trades_used, created_at, updated_at)
    SELECT m.id, v_round.id,
           jsonb_build_object('slots', s.slots, 'captainPlayerId', m.captain_player_id, 'bank', m.bank), 0, f27_utc_now(), f27_utc_now()
      FROM turn_rows t
      JOIN missing m ON m.id = t.userteam_id
      JOIN slots s ON s.userteam_id = t.userteam_id
    ON CONFLICT (userteam_id, round_id) DO NOTHING
  )
  SELECT (SELECT max(id) FROM missing), (SELECT count(*) FROM turn_rows) INTO last_id, stored;

  -- Lineups added to a finished lock (a completion that found some missing): their earlier points are due again.
  IF stored > 0 AND v_turn.lineups_at IS NOT NULL THEN
    UPDATE turns SET lineups_at = NULL WHERE id = p_turn_id;
  END IF;
END
$fn$;

-- Scores the Round's completed Turns before this one again, with the roles and the captain of this Turn's lineup
-- snapshots (same points as f27_turn_userteam_scores), then the ranks if any score changed. Teams without a snapshot in
-- this Turn keep theirs. Idempotent. Returns the number of Turn scores changed.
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
    SELECT s.userteam_id, s.player_id, s.role, s.is_captain
      FROM userteam_turn_slots s
     WHERE s.turn_id = p_turn_id
  ), points AS (
    SELECT l.userteam_id, pp.turn_id,
           sum(round(pp.base_score * CASE
                 WHEN l.role = 'BENCH' THEN 0.5
                 WHEN l.role = 'STARTER' AND l.is_captain AND pp.outcome <> 'POSTPONED' THEN 2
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

-- Each team's points in the Turn. A Round's last Turn is not ranked here: f27_complete_round ranks it once, as final, in
-- the same transaction.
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
    SELECT s.userteam_id, s.player_id, s.role, s.is_captain
      FROM userteam_turn_slots s
     WHERE s.turn_id = p_turn_id
  ), points AS (
    SELECT l.userteam_id,
           sum(round(pp.base_score * CASE
                 WHEN l.role = 'BENCH' THEN 0.5
                 WHEN l.role = 'STARTER' AND l.is_captain AND pp.outcome <> 'POSTPONED' THEN 2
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

-- 7. A new or test database had nothing to copy: no way back to keep.
DO $drop$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM f27_old.userteam_turns) THEN
    DROP SCHEMA f27_old CASCADE;
  END IF;
END
$drop$;
