-- Removes what the dry run added (their teams, slots, Rounds and Turns cascade from the users) and the scratch
-- price table. The throwaway player account goes with `scripts/user.mjs --delete`. Prices, results and lock times
-- stay changed: the backup restore (or the admin Reset) brings those back.
DELETE FROM users WHERE email LIKE 'dryrun%@example.com';
DROP TABLE IF EXISTS zz_dryrun_prices;
SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM userteams) AS userteams;
