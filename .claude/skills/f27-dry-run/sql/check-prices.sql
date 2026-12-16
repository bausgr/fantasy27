-- Independent price check for one completed Round (--set season=E2026 --set round=15): raw stats -> expected new
-- price vs the engine's, against the prices kept by snapshot-prices.sql just before the Round was completed.
-- EFC formula: played or coach -> clamp(0.1 * round((score - 1.1 * price) / 2.5), +-1) (score = base score with
-- the win bonus, or the coach score); DNP (club played, he didn't) -> -0.1; no game -> unchanged; a change never
-- goes below 4.0.
-- Assumes one game per club in the Round. "bad" must be 0.
WITH g AS (
  SELECT eg.game_code, eg.home_code, eg.away_code, eg.home_score, eg.away_score, coalesce(eg.overtimes,0) ot
    FROM turn_games tg JOIN turns t ON t.id = tg.turn_id JOIN elg_games eg ON eg.game_code = tg.game_code
   WHERE t.round_id = (SELECT id FROM rounds WHERE season_code = ':season' AND number = :round) AND tg.outcome = 'PLAYED'),
club AS (
  SELECT game_code, home_code code, home_score - away_score margin, ot FROM g
  UNION ALL SELECT game_code, away_code, away_score - home_score, ot FROM g),
pl AS (
  SELECT p.id, p.position::text pos, z.price old, p.price new, c.game_code, c.margin, c.ot, p.player_code
    FROM players p JOIN zz_dryrun_prices z ON z.id = p.id LEFT JOIN club c ON c.code = p.team_code
   WHERE p.season_code = ':season'),
sc AS (
  SELECT pl.*, s.time_played,
    (SELECT round(v + CASE WHEN pl.margin > 0 THEN 0.1 * abs(v) ELSE 0 END, 1) FROM (SELECT (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
        - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3) - (s.free_throws_attempted - s.free_throws_made)
        - s.turnovers - s.blocks_against - s.fouls_commited)::numeric v) q) base
    FROM pl LEFT JOIN elg_player_game_stats s ON s.game_code = pl.game_code AND s.player_code = pl.player_code),
exp AS (
  SELECT id, pos, old, new,
    CASE WHEN game_code IS NULL THEN old
         WHEN pos = 'HC' THEN greatest(least(old, 4.0), old + greatest(-1.0, least(1.0, 0.1 * round(
              ((CASE WHEN margin > 0 THEN CASE WHEN ot > 0 OR margin <= 10 THEN 10 WHEN margin <= 20 THEN 20 ELSE 25 END
                     WHEN margin < 0 THEN CASE WHEN ot > 0 OR -margin <= 10 THEN -5 WHEN -margin <= 20 THEN -10 ELSE -20 END ELSE 0 END)
               - 1.1 * old) / 2.5))))
         WHEN coalesce(time_played, 0) = 0 THEN greatest(least(old, 4.0), old - 0.1)
         ELSE greatest(least(old, 4.0), old + greatest(-1.0, least(1.0, 0.1 * round((base - 1.1 * old) / 2.5)))) END AS expected
    FROM sc)
SELECT count(*) players, count(*) FILTER (WHERE expected = new) ok, count(*) FILTER (WHERE expected <> new) bad,
       count(*) FILTER (WHERE new <> old) changed, count(*) FILTER (WHERE new < 4.0) below_floor,
       count(*) FILTER (WHERE pos = 'HC' AND new <> old) coaches_changed,
       (SELECT json_agg(x) FROM (SELECT id, pos, old, new, expected FROM exp WHERE expected <> new LIMIT 5) x) samples
  FROM exp;
