-- Hand-written. "Delete team" (Chris, 2026-12-24): a team is deactivated, never deleted. Its row and history stay in the
-- database, the app shows it nowhere, it doesn't count towards the 2 teams, and its name and number are free again.

ALTER TABLE "userteams" ADD COLUMN "deactivated_at" TIMESTAMP(3);

-- Unique among the active teams only.
DROP INDEX "userteams_user_id_competition_season_code_team_number_key";
CREATE UNIQUE INDEX "userteams_user_id_competition_season_code_team_number_key"
  ON "userteams"("user_id", "competition", "season_code", "team_number") WHERE (deactivated_at IS NULL);
DROP INDEX "userteams_competition_season_code_name_key_key";
CREATE UNIQUE INDEX "userteams_competition_season_code_name_key_key"
  ON "userteams"("competition", "season_code", "name_key") WHERE (deactivated_at IS NULL);

-- As in benched_points, except that a deactivated team gets no lineup snapshot (so no points from then on).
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
     AND u.deactivated_at IS NULL
     AND s.n = 11
  ON CONFLICT (userteam_id, turn_id) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- Same shape as the Phase 5 Round base: { slots, captainPlayerId, bank }.
  INSERT INTO userteam_rounds (userteam_id, round_id, base, trades_used, created_at, updated_at)
  SELECT ut.userteam_id, v_round.id, ut.lineup - 'formation', 0, f27_utc_now(), f27_utc_now()
    FROM userteam_turns ut
   WHERE ut.turn_id = p_turn_id
  ON CONFLICT (userteam_id, round_id) DO NOTHING;

  PERFORM f27_rescore_round(p_turn_id);

  RETURN v_count;
END
$fn$;

-- As in turn_engine, except that deactivated teams get no rank and leave no gap. Final ranks of Rounds completed before
-- a team was deactivated stay as they were.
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
     WHERE ur.round_id = p_round_id AND ur.score IS NOT NULL AND u.deactivated_at IS NULL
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
       AND u.first_saved_at IS NOT NULL AND u.deactivated_at IS NULL
  )
  UPDATE userteams u
     SET global_rank = ranked.rn
    FROM ranked
   WHERE u.id = ranked.id AND u.global_rank IS DISTINCT FROM ranked.rn;
END
$fn$;
