---
name: f27-season-sim
description: Season simulation of Fantasy27 on the local database - resets the game to Round 1 (every team emptied, budget 100), then plays every Round and Turn up to where the real game stands with 10 simulated users plus the admins (2 teams each), the real box scores, real trades and swaps through the app's own save code, the engine's lock and completion, and independent score and price checks; ends with the real lock times back (e.g. Round 18 Turn 2 Substitutions open). Use this whenever Chris wants to "simulate the season", "run the simulation", "play the season to the current Round", "fill the game with fake teams", test the app "from Round 1 to now", look at every page with a full season of data, or check rankings, prices and team pages after many Rounds, even if he doesn't say "simulation". For one Round played live in the browser (exact-second lock, live scores), use the f27-dry-run skill instead.
---

# Fantasy27 season simulation

`npm run sim` resets the E2026 game to Round 1 and plays it to where the real game stands, so every page has a
full season of data: rankings, prices, team histories, Round reports. It never touches players, clubs, initial
values or box scores; it rewrites game results, prices, userteams and (while it runs) lock times, clubs and
coach codes, all put back at the end. Design: `docs/superpowers/specs/2026-12-18-season-simulation-design.md`.

Local database only: the code refuses any database host but localhost/127.0.0.1/::1, `NODE_ENV=production` and
Vercel (`src/sim/guard.ts`).

## Steps

1. **Chris's OK.** It rewrites local game data (results, prices, all userteams emptied and refilled). Ask first,
   every time.
2. **Backup** (read-only), with the dry-run skill's script:

   ```powershell
   node .claude/skills/f27-dry-run/scripts/backup.mjs "C:/Claude Code/fantasy27-backups/fantasy27-<YYYY-MM-DD>-before-sim.dump"
   ```

3. **Run** (from the project root; it syncs new games, results, rosters and box scores first, then plays):

   ```powershell
   npm run sim
   ```

   Options: `-- --seed 31` (another random run; default 27, the same seed repeats the same decisions on the same
   data), `-- --no-sync` (skip the sync), `-- --manual "Bausada1"` (a team Chris plays himself: the reset empties it,
   then the simulation never touches it; repeat it for a second team), `-- --restore-times` (only put back the originals of a run that stopped
   halfway, or end a paused one), `-- --pauses` (see "Playing along"). A running `npm run dev` may stay up: its ticker waits while the "Season simulation" job runs.
4. **Browse.** With `npm run dev`, sign in at http://localhost:3000 as any `sim01…sim10@example.com` (password in
   the file the report names, in the OS temp folder; never print it) or as admin.
5. **Restore** the backup only if Chris asks (`restore.mjs <file> --yes`, destructive: his yes first). Never
   restore a backup older than 2026-12-14 (initial values).

The panel can start the same run: **Testing › Season simulation** (only with `ALLOW_GAME_RESET=true` on a local
database). It asks for confirmation and takes no backup.

## Playing along (a run with pauses)

Only when Chris asks to play along; otherwise runs go straight through. On the panel: tick "Stop at every game mode",
then Run simulation, Continue, End simulation. On the command line: `npm run sim -- --pauses --manual "Bausada1"`, then
`npm run sim -- --continue` for each move. Prefer the panel: it clears the dev server's caches itself.

- The run waits in every game mode as long as Chris likes, over restarts and new sessions; nothing moves by itself.
  Continue only on his go. Each Continue is one move:
  - Trades open or Substitutions open → Live games: first every simulated team makes its moves, then every team is
    locked and the box scores show as live scores. So Chris saves his own team before he clicks Continue.
  - Live games → Check results: the games are over.
  - Check results → the next open mode: the app evaluates players and teams and updates the rankings (after a Round's
    last Turn the prices too). No team moves at the opening.
- The simulated teams' moves: with trades open a random number of trades, from none to all they have left of the 4 this
  Round (0 to 11 while trades are unlimited; a team never saved picks its 11), then swaps for about half the teams,
  sometimes a formation, and a captain; with substitutions open swaps only, for about half the teams. All through the
  app's rules (bank, trades, positions, players per club) and its save code.
- Teams change only in the open modes (the Turn's lock is 30 days ahead there); in Live games and Check results nobody
  can change one. Open pages follow within about 5 seconds.
- Where the real game stands the run ends by itself, as a straight one does; the simulated teams have made their moves
  there.
- End simulation (or `--restore-times`) puts the originals back and leaves the game at that Round. Its real lock time
  has passed, so the dev server's ticker locks it at once: afterwards run again, or restore the backup with Chris's yes.
- A step that failed can be continued: it picks up where the game is. If the dev server restarted during a step, wait
  5 minutes (until the job is marked failed), then continue.
- Starting again from Round 1 over a paused run is its own choice (`--restart`, or the panel's red button).
- Don't run the schedule sync or build Rounds while a run is paused: both would undo its moved times.

### More users, to see how the app copes

Chris gives a number each Round. While the run waits in Trades open, the panel's **New users** field (1 to 100,000) goes
with Continue, which adds them first, or with **Only add users**: random users at `@load.example.com`, 1 or 2 teams each,
written 500 users at a time. They play from that Round with the late-join budget and pick their 11 on that Continue. Back up
before the first addition. Their emails and the password they share (one per addition) are in `f27-load-users.txt` in the OS
temp folder (never print it). They stay for later runs, with the teams they have.

The panel's **Time per step** table lists every step of the run: Lock and Evaluation are the app's own work, Teams' moves
the simulation's decisions with the app's saves one after another (also shown per team), Checks the simulation's recount.
Compare steps of the same kind. **Redis** counts the commands the whole server sent during the step, and those not
answered within 2 seconds or failed: the app goes on without Redis then (waits of just over 2 seconds, and an unsaved
change may not be kept). A dash means no Redis is set, or a step from before 2026-12-27.

**Time for teams** (next to Continue, in the open modes; 1 to 30 minutes, 3 at first): the simulated teams decide first,
then the period starts and each opens its team, stores its changes and saves at a time of its own, half of them in the last
quarter. Chris can save his own teams meanwhile. When the time is up every simulated team must be complete, then all are
locked; if the app can't keep up the lock waits, and the table says how long. An error "not locked" means some team could
not be saved twice: Continue tries those again, no other team moves twice.

**Teams saving at once** (the choice "At the same moment") makes that many teams save at the same moment, as managers do
just before a lock: every team decides first, then the saves run in bursts of that size. Its Saves column shows the typical
and slowest wait for one save and how many failed; a failed one is tried once more, alone. **Failed again** should be 0: those
teams keep their old lineup, or have none if they are new. The error is in the report's warnings. The bursts call the save
code inside the server, so sign-in, limits and the network are not part of the times.

## Reading the report

One line per Round: Turns completed, teams saved, trades, swaps, refused moves (the rules said no to a manager's
idea: normal), refused saves (the server said no to a team the client rules accepted: **should be 0**, a refusal
is a bug), teams over the club limit (after a mid-season switch; allowed), checks, top 3.

- **Checks** recount every Turn's team scores and every Round's prices from the raw box scores
  (`src/sim/checks.ts`, the engine's rules: win bonus +10% of |PIR|, coach bands, starting captain x2, bench
  x0.5, postponed game = season average). Anything but `OK` is an engine bug or a check bug: investigate.
- **Ended at** must be where the real game stands (on 2026-12-18: Round 18 Turn 2, Substitutions open).
- **Warnings**: a Turn whose lock has passed but whose games have no final stats means the sync hasn't got them
  yet (run it again later); "a previous run had stopped halfway" means its originals were restored first.

## Things that look like bugs but aren't

- The current Turn locks at its **real** time (e.g. 17:30 UTC): from then the dev server's ticker runs the live
  path on the real API, as in production. A run made after a Turn's real lock locks it as soon as the dev server
  starts.
- **Departed players** (left the EuroLeague mid-season) are added as inactive game players with no price, valid
  in the Rounds they played. They show on the panel's **Missing prices** page until Chris enters their values.
- A team can hold **more than 4 players of one club** after a switch: the rules let a team keep what it held.
- A club's **coach row** keeps its id and price when the coach changes; only the name (player code) changes. In
  Rounds before the change the simulation shows the old coach on that row.
- Users and teams are created once; later runs empty and refill the same teams. Every account that can sign in has two (not
  inactive or unverified ones); teams given with `--manual` are emptied but not refilled.
- After a **CLI run without Redis**, the running dev server still has its own copy of the game state and market
  for up to 60 s: reload the pages after a minute (a panel run clears it itself).

## If a run stops halfway

**Ctrl+C** stops the CLI run at its next step and puts the originals back (a second Ctrl+C quits at once). The
originals live in the scratch schema `f27_sim` (outside Prisma's migrations) during a run, with a heartbeat;
while it exists the ticker waits. A run that died without a word (killed, or the dev server restarted under a
panel run) is marked failed once its heartbeat is 5 minutes old, so a new run can start; the next run restores the
originals first. To restore without running: `npm run sim -- --restore-times` (refused while a run is alive).
The game itself is left mid-season: run again (or restore the backup with Chris's yes).
