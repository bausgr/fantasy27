-- Hand-written. The lock and the scoring at more than 100,000 teams (Chris, 2026-12-27; measured in
-- docs/superpowers/specs/2026-12-27-scaling-100k-design.md, stage 2a). Same scores, ranks and lineups as before.
--
-- 1. The lock in steps: f27_close_turn (the statuses, milliseconds, in the tick's transaction), then f27_store_lineups
--    in portions and f27_finish_lineups, each call its own transaction. turns.lineups_at says all of it is done, so a
--    lock that stopped halfway is carried on by the next tick. f27_lock_turn does the three at once (completion).
-- 2. One write per row in the ranks, team values worked out once, unchanged rows left alone.
-- 3. A Round's last Turn is ranked once (final), not provisionally first.
--
-- The functions that read every team set their own work_mem (the 4 MB default spills their sorts to disk) and no jit, and
-- those that join every team's rows no nested loops: until Postgres analyzes the table again, the planner takes the
-- lineups stored a moment ago for one row and would compare every team with every other (more than 8 minutes).

-- When every lineup of the Turn's lock was stored, and the Round's earlier points were scored again with them.
ALTER TABLE "turns" ADD COLUMN "lineups_at" TIMESTAMPTZ(6);
UPDATE "turns" SET "lineups_at" = CURRENT_TIMESTAMP WHERE "status" <> 'UPCOMING';

-- Closes a Turn: the statuses only. Saves hold game_settings FOR SHARE, so this waits for those under way; from its
-- commit on nobody can change a team, and the lineups can be stored after it. Idempotent.
CREATE FUNCTION f27_close_turn(p_turn_id integer) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_round rounds%ROWTYPE;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_close_turn: turn % not found', p_turn_id;
  END IF;
  SELECT * INTO v_round FROM rounds WHERE id = v_turn.round_id FOR UPDATE;

  UPDATE turns SET status = 'LOCKED', lineups_at = NULL, updated_at = f27_utc_now() WHERE id = p_turn_id AND status = 'UPCOMING';
  UPDATE rounds SET status = 'IN_PROGRESS', updated_at = f27_utc_now() WHERE id = v_round.id AND status = 'UPCOMING';
  UPDATE game_settings
     SET status = 'GAME_LOCKED', status_changed_at = f27_utc_now(), updated_at = f27_utc_now()
   WHERE competition = v_round.competition AND current_turn_id = p_turn_id AND status IN ('TRADES_OPEN', 'SUBS_OPEN');
END
$fn$;

-- Stores the lineup of the next p_limit saved full teams (id above p_after, by id; a NULL limit means all) that have
-- none for this locked Turn, and their Round row. last_id is where the next portion starts, NULL when no team is left.
-- A deactivated team gets no lineup. The row lock on the Turn makes two servers take turns, and a completed Turn is
-- left alone.
CREATE FUNCTION f27_store_lineups(p_turn_id integer, p_after integer, p_limit integer, OUT last_id integer, OUT stored integer)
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

-- As in benched_points: scores the Round's completed Turns before this one again, with the roles and the captain of
-- this Turn's lineup snapshots (same points as f27_turn_userteam_scores), then the ranks if any score changed. Teams
-- without a snapshot in this Turn keep theirs. Idempotent. Returns the number of Turn scores changed.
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

-- After the last portion: the earlier Turns' points with the new lineups, then the mark that the lock is done.
-- Nothing to do when it is there already (another server finished first) or the Turn is completed.
CREATE FUNCTION f27_finish_lineups(p_turn_id integer) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_finish_lineups: turn % not found', p_turn_id;
  END IF;
  IF v_turn.status <> 'LOCKED' OR v_turn.lineups_at IS NOT NULL THEN
    RETURN;
  END IF;
  PERFORM f27_rescore_round(p_turn_id);
  UPDATE turns SET lineups_at = now() WHERE id = p_turn_id;
END
$fn$;

-- The whole lock in one transaction, for a completion: it stores what the tick missed, or locks a next Turn whose lock
-- time has passed. Idempotent, and nearly free when every lineup is stored. Returns the number of new snapshots.
CREATE OR REPLACE FUNCTION f27_lock_turn(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  v_count integer;
BEGIN
  PERFORM f27_close_turn(p_turn_id);
  SELECT s.stored INTO v_count FROM f27_store_lineups(p_turn_id, 0, NULL) s;
  PERFORM f27_finish_lineups(p_turn_id);
  RETURN v_count;
END
$fn$;

-- As in userteam_deactivation (order: score, team value, bank, the team created first; deactivated teams get no rank and
-- leave no gap), in one statement: each Round row and each team is written once, and only when something changes.
CREATE OR REPLACE FUNCTION f27_rank(p_round_id integer, p_final boolean) RETURNS void
LANGUAGE plpgsql SET work_mem = '64MB' SET jit = off SET enable_nestloop = off AS $fn$
DECLARE
  v_round rounds%ROWTYPE;
BEGIN
  SELECT * INTO v_round FROM rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_rank: round % not found', p_round_id;
  END IF;

  WITH team AS MATERIALIZED (
    SELECT u.id, u.bank, u.bank + coalesce(s.value, 0) AS value,
           u.deactivated_at IS NULL AS active,
           u.deactivated_at IS NULL AND u.first_saved_at IS NOT NULL AS in_league
      FROM userteams u
      LEFT JOIN (SELECT us.userteam_id, sum(p.price) AS value
                   FROM userteam_slots us
                   JOIN players p ON p.id = us.player_id
                  GROUP BY us.userteam_id) s ON s.userteam_id = u.id
     WHERE u.competition = v_round.competition AND u.season_code = v_round.season_code
  ), turn_total AS (
    SELECT ut.userteam_id, sum(ut.score) AS total
      FROM userteam_turns ut
     WHERE ut.turn_id = ANY (ARRAY(SELECT id FROM turns WHERE round_id = p_round_id)) AND ut.score IS NOT NULL
     GROUP BY ut.userteam_id
  ), this_round AS MATERIALIZED (
    -- A team without Turn scores keeps its Round row as it is.
    SELECT ur.userteam_id, ur.rank AS old_rank,
           coalesce(t.total, ur.score) AS score,
           CASE WHEN t.userteam_id IS NULL THEN ur.final ELSE p_final END AS final
      FROM userteam_rounds ur
      LEFT JOIN turn_total t ON t.userteam_id = ur.userteam_id
     WHERE ur.round_id = p_round_id
  ), round_rank AS (
    SELECT r.userteam_id, row_number() OVER (ORDER BY r.score DESC, team.value DESC, team.bank DESC, team.id ASC) AS rn
      FROM this_round r
      JOIN team ON team.id = r.userteam_id
     WHERE r.score IS NOT NULL AND team.active
  ), round_new AS (
    SELECT r.userteam_id, r.score, r.final, coalesce(k.rn, r.old_rank)::integer AS rank
      FROM this_round r
      LEFT JOIN round_rank k ON k.userteam_id = r.userteam_id
  ), round_written AS (
    UPDATE userteam_rounds ur
       SET score = n.score, final = n.final, rank = n.rank, updated_at = f27_utc_now()
      FROM round_new n
     WHERE ur.round_id = p_round_id AND ur.userteam_id = n.userteam_id
       AND (ur.score, ur.final, ur.rank) IS DISTINCT FROM (n.score, n.final, n.rank)
  ), season AS (
    -- This Round from this_round: the statement still sees the table as it was before round_written.
    SELECT x.userteam_id, sum(x.score) AS total
      FROM (SELECT userteam_id, score FROM userteam_rounds WHERE round_id <> p_round_id
            UNION ALL
            SELECT userteam_id, score FROM this_round) x
     GROUP BY x.userteam_id
  ), league AS (
    SELECT team.id, coalesce(s.total, 0) AS total,
           CASE WHEN team.in_league
                THEN row_number() OVER (PARTITION BY team.in_league
                                        ORDER BY coalesce(s.total, 0) DESC, team.value DESC, team.bank DESC, team.id ASC) END AS rn
      FROM team
      LEFT JOIN season s ON s.userteam_id = team.id
  )
  UPDATE userteams u
     SET season_score = l.total, global_rank = coalesce(l.rn, u.global_rank), updated_at = f27_utc_now()
    FROM league l
   WHERE u.id = l.id
     AND (u.season_score IS DISTINCT FROM l.total OR (l.rn IS NOT NULL AND u.global_rank IS DISTINCT FROM l.rn));
END
$fn$;

-- As in turn_engine, except that a Round's last Turn is not ranked here: f27_complete_round ranks it once, as final,
-- in the same transaction.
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
