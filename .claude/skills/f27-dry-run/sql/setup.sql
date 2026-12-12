-- Dry-run setup (--set season=E2026 --set target=15). Local database only, after a backup.
-- Prices from season PIR averages, 8 fake managers with a saved team each, the target Round and the next one moved
-- into the future (locks AND tip-offs), then the real engine replays every Round before the target, Turn by Turn.
-- Ends with the target Round's Turn 1 open for trades. One transaction: an error leaves nothing behind.
BEGIN;
SELECT setseed(0.27);

-- 0. Start from a clean season: Reset (admin Turn control, "Testing only") or restore a clean backup first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM players_performance WHERE season_code = ':season') THEN
    RAISE EXCEPTION 'Season :season already has results. Run the admin Reset (Turn control, Testing only) first.';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE email LIKE 'dryrun%@example.com') THEN
    RAISE EXCEPTION 'The dryrun managers already exist. Run sql/cleanup.sql first.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM rounds WHERE season_code = ':season' AND number = :target + 1) THEN
    RAISE EXCEPTION 'Round :target + 1 does not exist in :season: pick an earlier target Round.';
  END IF;
END $$;

-- 1. Starting prices from each player's season PIR average (coaches 6.0). Not locked, like the CSV import.
UPDATE players p SET initial_value = v.price, price = v.price, updated_at = now()
  FROM (
    SELECT p2.id,
           CASE WHEN p2.position = 'HC' THEN 6.0
                ELSE least(18, greatest(4, round(4 + coalesce(a.avg_pir, 0) * 0.45, 1))) END AS price
      FROM players p2
      LEFT JOIN (
        SELECT s.player_code, avg(s.valuation) AS avg_pir
          FROM elg_player_game_stats s JOIN elg_games g ON g.game_code = s.game_code
         WHERE g.season_code = ':season' AND s.time_played > 0
         GROUP BY s.player_code
      ) a ON a.player_code = p2.player_code
     WHERE p2.season_code = ':season'
  ) v
 WHERE p.id = v.id;

-- 2. Eight fake managers (no password: they never sign in) with a saved team each, joined in Round 1.
--    Favourite clubs must be real club codes of the season (foreign key).
INSERT INTO users (name, email, role, status, updated_at, first_name, last_name, email_verified_at, terms_accepted_at)
SELECT f || ' ' || l, 'dryrun' || n || '@example.com', 'USER', 'ACTIVE', now(), f, l, now(), now()
  FROM (VALUES (1,'Maria','Georgiou'),(2,'Luka','Petrovic'),(3,'Ana','Garcia'),(4,'Mehmet','Yilmaz'),
               (5,'Ruta','Kazlauskas'),(6,'Noam','Levi'),(7,'Giulia','Rossi'),(8,'Lukas','Muller')) x(n, f, l);

INSERT INTO userteams (competition, season_code, user_id, team_number, name, name_key, favourite_team_code, budget, bank, formation,
                       joined_round_id, first_saved_at, version, updated_at)
SELECT 'E', ':season', u.id, 1, t.name, lower(t.name), t.club, 100, 0, '2-2-1',
       (SELECT id FROM rounds WHERE season_code = ':season' AND number = 1), now(), 1, now()
  FROM (VALUES (1,'Downtown Kings','OLY'),(2,'Paint Wolves','PAR'),(3,'Fast Break','MAD'),(4,'Baseline Eagles','ULK'),
               (5,'Glass Cleaners','ZAL'),(6,'Buzzer Beaters','TEL'),(7,'Corner Snipers','MIL'),(8,'Full Court Owls','MUN')) t(n, name, club)
  JOIN users u ON u.email = 'dryrun' || t.n || '@example.com';

-- Slots: 4 G, 4 F, 2 C (distinct random players priced at most 9.0) and a coach; 2-2-1 with slot 3 as 6th man.
INSERT INTO userteam_slots (userteam_id, slot, position, role, player_id)
SELECT ut.id, s.slot, s.position::"GamePosition", s.role::"SlotRole", c.id
  FROM userteams ut
  JOIN (VALUES (1,'G','STARTER',1),(2,'G','STARTER',2),(3,'G','SIXTH',3),(4,'G','BENCH',4),(5,'F','STARTER',1),(6,'F','STARTER',2),
               (7,'F','BENCH',3),(8,'F','BENCH',4),(9,'C','STARTER',1),(10,'C','BENCH',2),(11,'HC','COACH',1)) s(slot, position, role, k) ON true
  JOIN LATERAL (
    SELECT p.id, row_number() OVER (ORDER BY md5(ut.id::text || '-' || p.id)) AS k
      FROM players p WHERE p.season_code = ':season' AND p.position::text = s.position AND p.price <= 9
  ) c ON c.k = s.k
 WHERE ut.user_id IN (SELECT id FROM users WHERE email LIKE 'dryrun%@example.com');

UPDATE userteams ut SET captain_player_id = (SELECT player_id FROM userteam_slots WHERE userteam_id = ut.id AND slot = 5),
       bank = 100 - (SELECT sum(p.price) FROM userteam_slots s JOIN players p ON p.id = s.player_id WHERE s.userteam_id = ut.id)
 WHERE ut.user_id IN (SELECT id FROM users WHERE email LIKE 'dryrun%@example.com');

-- 3. The target Round and the next one move into the future, so finishing the Round before opens the target for
--    trades. Tip-offs move with their Turn: a past tip-off makes every player of that club "Played" (no swaps).
UPDATE turns t SET lock_at = now() + CASE WHEN r.number = :target THEN interval '2 hours' ELSE interval '1 day' END + interval '1 hour' * (t.number - 1)
  FROM rounds r WHERE r.id = t.round_id AND r.season_code = ':season' AND r.number IN (:target, :target + 1);
UPDATE elg_games g SET tip_off_at = x.lock_at + interval '1 minute' * (x.k - 1)
  FROM (SELECT tg.game_code, t.lock_at, row_number() OVER (PARTITION BY t.id ORDER BY g2.tip_off_at, tg.game_code) AS k
          FROM turn_games tg JOIN turns t ON t.id = tg.turn_id JOIN rounds r ON r.id = t.round_id JOIN elg_games g2 ON g2.game_code = tg.game_code
         WHERE r.season_code = ':season' AND r.number IN (:target, :target + 1)) x
 WHERE g.game_code = x.game_code;

-- Fast live phase for the walk: fetch every minute, final stats 1 minute after a game ends.
UPDATE game_settings SET live_enabled = true, live_poll_minutes = 1, live_grace_minutes = 1 WHERE season_code = ':season';

-- 4. History: the real engine over every Round before the target (lock snapshots, performances, scores, ranks,
--    and prices at each Round's end). Each f27_complete_turn needs the Turn current and Check live scores.
UPDATE game_settings SET current_round_id = (SELECT id FROM rounds WHERE season_code = ':season' AND number = 1),
       current_turn_id = (SELECT t.id FROM turns t JOIN rounds r ON r.id = t.round_id WHERE r.season_code = ':season' AND r.number = 1 ORDER BY t.number LIMIT 1)
 WHERE season_code = ':season';
DO $$
DECLARE t record; res text;
BEGIN
  FOR t IN SELECT tu.id FROM turns tu JOIN rounds r ON r.id = tu.round_id
            WHERE r.season_code = ':season' AND r.number < :target ORDER BY r.number, tu.number LOOP
    UPDATE game_settings SET current_turn_id = t.id, status = 'CHECK_LIVE_SCORES' WHERE season_code = ':season';
    res := f27_complete_turn(t.id);
  END LOOP;
  RAISE NOTICE 'Replay done; status now %', res;
END $$;

SELECT r.number AS round, s.status::text AS status, t.number AS turn, t.id AS turn_id, t.lock_at::text AS lock_at_utc,
       (SELECT count(*) FROM userteams WHERE season_code = ':season') AS teams
  FROM game_settings s JOIN rounds r ON r.id = s.current_round_id JOIN turns t ON t.id = s.current_turn_id
 WHERE s.season_code = ':season';
COMMIT;
