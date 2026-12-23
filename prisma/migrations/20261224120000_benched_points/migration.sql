-- Hand-written. Substitutions after a player has played (Chris, 2026-12-24): a player who hasn't played yet can take
-- the place of one who has. A player's last place in the Round decides for all his points of the Round, so a benched
-- starter's earlier points are halved. The re-score runs when the next Turn locks (f27_lock_turn), so stored Turn,
-- Round and season scores are right through the whole Turn. Teams that move no such player keep their scores.

-- Scores the Round's completed Turns before this one again, with the roles and the captain of this Turn's lineup
-- snapshots (same points as f27_turn_userteam_scores), then the ranks if any score changed. Teams without a snapshot
-- in this Turn keep theirs. Idempotent. Returns the number of Turn scores changed.
CREATE OR REPLACE FUNCTION f27_rescore_round(p_turn_id integer) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  v_turn turns%ROWTYPE;
  v_count integer;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE id = p_turn_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'f27_rescore_round: turn % not found', p_turn_id;
  END IF;

  WITH lineup AS (
    SELECT ut.userteam_id,
           (e ->> 'playerId')::integer AS player_id,
           e ->> 'role' AS role,
           (ut.lineup ->> 'captainPlayerId')::integer AS captain_id
      FROM userteam_turns ut
     CROSS JOIN LATERAL jsonb_array_elements(ut.lineup -> 'slots') AS e
     WHERE ut.turn_id = p_turn_id
  ), earlier AS (
    SELECT ut.userteam_id, ut.turn_id
      FROM userteam_turns ut
      JOIN turns t ON t.id = ut.turn_id
     WHERE t.round_id = v_turn.round_id AND t.number < v_turn.number AND t.status = 'COMPLETED'
       AND ut.userteam_id IN (SELECT userteam_id FROM lineup)
  ), points AS (
    SELECT er.userteam_id, er.turn_id,
           coalesce(sum(round(pp.base_score * CASE
                 WHEN l.role = 'BENCH' THEN 0.5
                 WHEN l.role = 'STARTER' AND l.player_id = l.captain_id AND pp.outcome <> 'POSTPONED' THEN 2
                 ELSE 1
               END, 1)), 0) AS score
      FROM earlier er
      JOIN lineup l ON l.userteam_id = er.userteam_id
      LEFT JOIN players_performance pp ON pp.player_id = l.player_id AND pp.turn_id = er.turn_id
     GROUP BY er.userteam_id, er.turn_id
  )
  UPDATE userteam_turns ut
     SET score = points.score, scored_at = now()
    FROM points
   WHERE ut.userteam_id = points.userteam_id AND ut.turn_id = points.turn_id AND ut.score IS DISTINCT FROM points.score;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    PERFORM f27_rank(v_turn.round_id, false);
  END IF;
  RETURN v_count;
END
$fn$;

-- As in turn_engine, plus the re-score of the Round's earlier Turns at the end.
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

  PERFORM f27_rescore_round(p_turn_id);

  RETURN v_count;
END
$fn$;

UPDATE "content_sections" SET "body" = $t$Substitutions are free and unlimited. Swap a starter with a player of the same position, or make any bench player your 6th man; change the formation to change the shape of the starting five. Between Turns, a player who hasn't played yet in this Round can take the place of one who has: of the same position in the starting five, of any position as 6th man. The player who goes to the bench then counts half for the whole Round, points he already has included, and can't come back. A captain who has played stays captain. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'subs' AND "body" = $t$Substitutions are free and unlimited. Swap a starter with a player of the same position, or make any bench player your 6th man; change the formation to change the shape of the starting five. Between Turns, only players who haven't played yet in this Round can be moved. A player moved to the bench scores half points. Line up the players who play in Turn 1 before the Round starts, and keep options for later Turns.$t$;
