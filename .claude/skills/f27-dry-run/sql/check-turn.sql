-- Independent Turn score check (--set turn=<turn id>): raw elg stats + the lineup snapshot, not the engine's players_performance.
-- Base = PIR + 10% of |PIR| on a win (so -5 becomes -4.5), coach bands, captain x2, bench x0.5. "hand" must equal "engine" for every team.
WITH tg AS (
  SELECT g.game_code, g.home_code h, g.away_code a, g.home_score hs, g.away_score aws, coalesce(g.overtimes,0) ot
    FROM turn_games t JOIN elg_games g ON g.game_code = t.game_code WHERE t.turn_id = :turn AND t.outcome = 'PLAYED'),
slot AS (
  SELECT ut.userteam_id, (s->>'playerId')::int pid, s->>'role' role, (last.lineup->>'captainPlayerId')::int = (s->>'playerId')::int cap
    FROM userteam_turns ut JOIN turns t ON t.id = ut.turn_id
   -- the team's latest lineup in the Round decides (a player benched after he played counts half)
   CROSS JOIN LATERAL (SELECT ul.lineup FROM userteam_turns ul JOIN turns tl ON tl.id = ul.turn_id
                        WHERE ul.userteam_id = ut.userteam_id AND tl.round_id = t.round_id ORDER BY tl.number DESC LIMIT 1) last
   CROSS JOIN LATERAL jsonb_array_elements(last.lineup->'slots') s WHERE ut.turn_id = :turn),
pl AS (
  SELECT sl.*, p.player_code, p.team_code, p.position FROM slot sl JOIN players p ON p.id = sl.pid),
game AS (
  SELECT pl.*, tg.game_code, (pl.team_code = tg.h) home,
         CASE WHEN pl.team_code = tg.h THEN tg.hs - tg.aws ELSE tg.aws - tg.hs END margin, tg.ot
    FROM pl JOIN tg ON pl.team_code IN (tg.h, tg.a)),
base AS (
  SELECT gm.userteam_id, gm.role, gm.cap, gm.position,
    CASE WHEN gm.position::text = 'HC' THEN
           CASE WHEN gm.margin > 0 THEN CASE WHEN gm.ot > 0 OR gm.margin <= 10 THEN 10 WHEN gm.margin <= 20 THEN 20 ELSE 25 END
                WHEN gm.margin < 0 THEN CASE WHEN gm.ot > 0 OR -gm.margin <= 10 THEN -5 WHEN -gm.margin <= 20 THEN -10 ELSE -20 END
                ELSE 0 END
         WHEN s.time_played IS NULL OR s.time_played = 0 THEN 0
         ELSE (SELECT round(v + CASE WHEN gm.margin > 0 THEN 0.1 * abs(v) ELSE 0 END, 1) FROM (SELECT (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
                    - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3) - (s.free_throws_attempted - s.free_throws_made)
                    - s.turnovers - s.blocks_against - s.fouls_commited)::numeric AS v) q) END AS b
    FROM game gm LEFT JOIN elg_player_game_stats s ON s.game_code = gm.game_code AND s.player_code = gm.player_code)
SELECT u.name, sum(round(b * CASE WHEN cap THEN 2 WHEN role = 'BENCH' THEN 0.5 ELSE 1 END, 1)) hand, ut.score engine
  FROM base JOIN userteams u ON u.id = base.userteam_id JOIN userteam_turns ut ON ut.userteam_id = u.id AND ut.turn_id = :turn
 GROUP BY u.name, ut.score ORDER BY u.name;
