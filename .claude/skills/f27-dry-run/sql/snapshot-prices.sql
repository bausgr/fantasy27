-- Keeps every price of the season just before "Complete Turn and Round" (--set season=E2026), for check-prices.sql.
-- A scratch table: cleanup.sql drops it (and the backup restore removes it anyway).
DROP TABLE IF EXISTS zz_dryrun_prices;
CREATE TABLE zz_dryrun_prices AS SELECT id, price FROM players WHERE season_code = ':season';
SELECT count(*) AS prices_kept FROM zz_dryrun_prices;
