-- Moves one Turn's lock to N minutes from now and its games' tip-offs after it, one every `gap` minutes
-- (--set turn=<turn id> --set minutes=3 --set gap=1). The first game tips off at the lock, as in the real schedule.
-- Move Turn 2 later than Turn 1's last tip-off, or it locks first. The game state and settings are cached 60 s:
-- wait a minute (or restart the preview server) before checking the countdown.
UPDATE turns SET lock_at = date_trunc('minute', now()) + interval '1 minute' * :minutes WHERE id = :turn;
UPDATE elg_games g SET tip_off_at = t.lock_at + interval '1 minute' * :gap * (x.k - 1)
  FROM (SELECT tg.game_code, row_number() OVER (ORDER BY g2.tip_off_at, tg.game_code) AS k
          FROM turn_games tg JOIN elg_games g2 ON g2.game_code = tg.game_code WHERE tg.turn_id = :turn) x,
       turns t
 WHERE g.game_code = x.game_code AND t.id = :turn;
SELECT t.id AS turn_id, t.number AS turn, t.lock_at::text AS lock_at_utc, min(g.tip_off_at)::text AS first_tip_off_utc,
       max(g.tip_off_at)::text AS last_tip_off_utc, count(*) AS games
  FROM turns t JOIN turn_games tg ON tg.turn_id = t.id JOIN elg_games g ON g.game_code = tg.game_code
 WHERE t.id = :turn GROUP BY t.id, t.number, t.lock_at;
