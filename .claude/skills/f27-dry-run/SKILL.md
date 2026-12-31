---
name: f27-dry-run
description: Browser dry run of the Fantasy27 Turn/Round engine on the local database - fake managers play one past Round live in the browser (lock, live scores, Turn and Round completion), with SQL checks, backup and restore. Use it to play or retest one Round, or to check a change to the engine, live scores, prices, rankings or team page in the running app. For a whole season, use f27-season-sim.
---

# Fantasy27 dry run with 8 fake managers

To play the whole season up to now with simulated users (no browser), use the `f27-season-sim` skill
(`npm run sim`); this one tests one Round live in the browser.

A dry run plays one real, already played EuroLeague Round through the live engine in the browser, on the
local database, with history behind it so rankings and prices mean something. It proves what unit and DB tests
can't: the exact-second lock with no reload, the ticker, the live poller against the real API, the admin Turn
control, and what a player actually sees at each status.

It rewrites a lot of data (prices, results, lock times, tip-offs) and needs an empty season. **So it runs only on a
separate local copy of the database, never on `fantasy27`**: that one holds the real game and the 100,000 load users
(`@load.example.com`), which Chris keeps for good. Chris approves the run and every restore. Everything here works on the local database only; the scripts refuse any other host.

## Tools in this folder

Run everything from the project root. `$S` below stands for `.claude/skills/f27-dry-run`.

| File | What it does |
|---|---|
| `scripts/sql.mjs` | Runs SQL (inline or `-f file`) in a UTC session, prints rows as JSON. `--set name=value` fills `:name`. |
| `scripts/backup.mjs <file.dump>` | `pg_dump` custom format. Read-only. |
| `scripts/restore.mjs <file.dump> --yes` | `pg_restore --clean --if-exists --no-owner` in one transaction, also over a database migrated after the backup (it drops the view `userteam_turn_slots` and `f27_old` first). Destructive. |
| `scripts/user.mjs` / `--delete` | Creates / deletes `preview-user@example.com`; the random password goes to a file in the OS temp folder. |
| `sql/setup.sql` | Prices back to the imported initial values (it stops if fewer than 200 have one; it never writes `initial_value`), the 8 managers and their teams, target Round moved to the future, replay of earlier Rounds. |
| `sql/status.sql` | Status, current Turn, the target Rounds' Turn ids, lock times and final counts. Read-only. |
| `sql/move-turn.sql` | One Turn's lock to N minutes from now, its tip-offs after it. |
| `sql/snapshot-prices.sql` | Prices just before the Round is completed (for the price check). |
| `sql/check-turn.sql` | Turn scores recomputed from raw stats vs the engine. |
| `sql/check-prices.sql` | New prices recomputed from raw stats vs the engine. |
| `sql/cleanup.sql` | Deletes the 8 managers (teams cascade) and the scratch table. |

The scripts load `.env` themselves and never print it. Don't read `.env`, and don't paste connection strings
or the throwaway password into chat.

## The run

### 1. Agree on it and back up

Ask Chris which Round to play (the "target": a past Round whose games have final stats, with a next Round in
the season) and get Chris's OK for the dry run. Then back up `fantasy27` outside the repo (read-only):

```bash
node $S/scripts/backup.mjs "C:/Claude Code/fantasy27-backups/fantasy27-<YYYY-MM-DD>-before-dry-run.dump"
```

Agree with Chris how to create the copy (for example `fantasy27_dryrun`), load this backup into it, and point both
these scripts and the dev server at it. The connection settings are Chris's to change. Then check, and check again before
every step that writes:

```bash
node $S/scripts/sql.mjs "SELECT current_database()"
```

If it prints `fantasy27`, or there is no copy, stop.

The game players' initial values (imported 2026-12-14 from the official site) must survive every run: the setup
and the Reset never write `initial_value`, and you restore only the backup taken in this step. Never restore a
dump older than 2026-12-14 (it has no initial values); if that ever happens, re-import
`prisma/data/initial-values-E2026.csv` (in the repo) in the panel (Game players → Import initial values).

### 2. Clean season

On the copy only. `setup.sql` stops if the season already has results or the managers exist. If it does, use the admin
**Testing → Reset to Round 1** page (type RESET; choose "Delete every team" if needed; the link
shows only with `ALLOW_GAME_RESET=true` in Chris's `.env`, so ask him to add it if it's missing), or
restore a clean backup into the copy, and run `cleanup.sql`. Stop the dev server before the setup, so the ticker doesn't
lock or poll halfway (the Reset leaves Round 1 locking at the next tick).

### 3. Set up and replay

```bash
node $S/scripts/sql.mjs -f $S/sql/setup.sql --set season=E2026 --set target=15
```

It ends on the target Round, Turn 1, Trades open (the replay of 14 Rounds took about 1.3 s). Then create the
player account with `node $S/scripts/user.mjs`.

### 4. Browser walk

Run `npm run dev -- --no-watch` in the background and open http://localhost:3000 in a Chrome tab. Find the Turn ids with `status.sql`, and move
Turn 1 close: `move-turn.sql --set turn=<T1 id> --set minutes=3 --set gap=1`, and Turn 2 well after Turn 1's last
tip-off plus the grace minute. Wait a minute after any direct SQL before you judge the page (60 s caches), or
restart the dev server.

Walk it as the throwaway player (password from the file `user.mjs` printed), in this order, with screenshots at
desktop 1440×900 and phone 390×844 where the look matters:

1. **Trades open**: create a team, buy, save; the countdown runs.
2. **Lock**: at 00:00:00 the page turns read-only without a reload (no Save, live banner with the red dot).
3. **Live**: points appear in the name plates and the score table; DNP only once a game is final; the home
   card's Round score includes the live Turn.
4. **Check results**: amber banner once every game is final.
5. Admin, **Turn control → Complete Turn**: the job line ends with "Turn 1 completed. Substitutions open for Turn 2."
6. **Substitutions open**: Turn 1 players keep their Round points and stay put; swap two others and save.
7. Turn 2 locks; the swap is in its snapshot; Turn 1 players show "T1" points in the Turn 2 table.
8. Run `snapshot-prices.sql`, then **Complete Turn and Round**: next Round, Turn 1, Trades open; rankings show
   final Round ranks; another team's page shows its lineup at the latest lock only.

Admin and player share one cookie: sign out of one before signing in to the other. On the admin sign-in, click
"Fill in the demo login" then **Sign in** (pressing Enter re-clicks the demo button).

### 5. Check the numbers

```bash
node $S/scripts/sql.mjs -f $S/sql/check-turn.sql --set turn=<turn id>
node $S/scripts/sql.mjs -f $S/sql/check-prices.sql --set season=E2026 --set round=<target>
```

Every team's `hand` must equal `engine`; `bad` must be 0 and `below_floor` 0. If a check disagrees, suspect
the check before the engine and read both: the last mismatch was the check using ×1.1 where the rule is
+10% of |PIR| (a −5 PIR on a win is −4.5, not −5.5).

### 6. Report, clean up, restore

Tell Chris what passed, what didn't, and which oddities are dry-run artifacts (below), with the screenshots.
Then `user.mjs --delete` and `cleanup.sql`, stop the dev server, and **ask** Chris whether to drop the copy or restore it
for another run (check `current_database()` first):

```bash
node $S/scripts/restore.mjs "<the backup>.dump" --yes
```

At the end Chris points the connection settings back at `fantasy27`.

## Things that look like bugs but aren't

- **Every player "Played", no swap buttons**: a tip-off in the past. A club counts as played once its game's
  tip-off has passed, so tip-offs must move with lock times (`setup.sql` and `move-turn.sql` do both).
- **Old lock time or status after direct SQL**: game state and settings are cached 60 s.
- **"Live" labels on later games, the home hero's first tip-off in the past**: real dates of Rounds the run
  didn't move.
- **Late images on phone screenshots**: lazy loading; scroll or wait before the screenshot.
- **The live poller fetches the real API** for the target Round's games; they are already final, so they flip to
  final within a poll or two. That's the point: the API path is real.
