-- Where the game stands (--set season=E2026 --set target=15): settings, and the target Round's and the next
-- Round's Turns with their ids, lock times (UTC), statuses and game counts. Read-only.
SELECT s.status::text AS status, r.number AS current_round, t.number AS current_turn, t.id AS current_turn_id,
       s.live_enabled, s.live_poll_minutes, s.live_grace_minutes, s.last_live_poll_at::text AS last_poll_utc, s.live_error
  FROM game_settings s LEFT JOIN rounds r ON r.id = s.current_round_id LEFT JOIN turns t ON t.id = s.current_turn_id
 WHERE s.season_code = ':season';
SELECT r.number AS round, r.status::text AS round_status, t.id AS turn_id, t.number AS turn, t.status::text AS turn_status,
       t.lock_at::text AS lock_at_utc, count(tg.game_code) AS games, count(tg.final_at) AS final, count(tg.stats_final_at) AS final_stats
  FROM rounds r JOIN turns t ON t.round_id = r.id LEFT JOIN turn_games tg ON tg.turn_id = t.id
 WHERE r.season_code = ':season' AND r.number IN (:target, :target + 1)
 GROUP BY r.number, r.status, t.id, t.number, t.status, t.lock_at ORDER BY r.number, t.number;
