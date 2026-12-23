# Season simulation (skill `f27-season-sim`) — design

Date: 2026-12-18. Status: approved by Chris on 2026-12-18.

## Intent

Before deploying, Chris wants to test the whole app locally on a believable season: every page (rankings, team
views, stats, prices, Turn control, home) with real data behind it, and the engine run over many Rounds and Turns,
not one. The simulation plays E2026 from Round 1 to the latest Turn with final stats, through the real statuses
(Trades open → Game locked → Check live scores → Substitutions open / next Round), with simulated managers who
build, trade and swap within the game rules. Afterwards Chris browses the app as any of them and looks for bugs and
design issues.

## Goals

- One command plays the whole season so far, always to the end (no stop point): every Turn whose played games all
  have final stats (`elg_games.stats_synced_at`), ending where the real game stands. On 2026-12-18 that is
  Rounds 1–17 and Round 18 Turn 1 (once the sync has its stats), ending in Round 18 Turn 2 Substitutions open.
  Round 19 is not played yet (first lock 2026-12-22), so it can't be in the run.
- 10 new users with random details, plus the 2 existing admins (ids 1 and 2, never deleted or changed beyond their
  teams), each with 2 randomly built teams: 24 teams.
- Every team change goes through the app's own rules (`src/shared/team-rules.ts`) and the app's own save code, so
  budget/bank, 4 trades per Round, at most 4 players per club, formations, the 6th man and "players who have
  played stay put" are enforced exactly as for a real user.
- Every Turn is locked and completed by the engine's own functions (`f27_lock_turn`, `f27_complete_turn`), the
  same ones the ticker and Turn control use.
- Running it again starts over from Round 1 without deleting users, game players, clubs or raw game data.

## Non-goals

- Not the HTTP layer: sign-in, CSRF and route guards are covered by the e2e suite. (Chris chose the script over
  driving the API, 2026-12-18.)
- Not the live poller against the real API: the box scores are already synced. (The run ends with the real
  schedule back in place, so the next `npm run dev` exercises the live path on Round 18 for real.)
- No player app pages, no emails, no Round reminders. (One admin panel page, below.)
- Not for any database except the local one.

## Anti-goals (a failure even if it runs)

- Imported initial values (`players.initial_value`) or raw EuroLeague data (`elg_*` except live snapshots) are
  changed or deleted.
- The admins' accounts change (password, role, status), or any non-simulation user is touched.
- Teams that break a rule get saved (a save the rules would refuse to a real user).
- The real schedule (lock times, tip-offs) is left shifted after the run, so Schedule and the home page show wrong
  dates.
- It runs while the dev server's ticker is running and the two fight over locks.

## Constraints found in the code

- **Time.** A club counts as "played" once its game's tip-off has passed (`clubsThatPlayed`), and the save refuses
  once the current Turn's `lock_at` has passed (SQL `now()` in the save transaction). Every real date of Rounds 1–18
  is in the past. `f27_complete_turn` / `f27_complete_round` also lock the next Turn at once if its `lock_at` has
  passed. So the run moves times and puts them back (below).
- **Completion** needs the Turn current, status `CHECK_LIVE_SCORES`, and every PLAYED game with `stats_synced_at`.
  The ticker normally sets Check live scores after the live poll; the run sets it directly (the stats are final).
- **Subs open.** Players whose club has played this Round can't move; in Turn 2 only players of clubs that play in
  Turn 2 or later can swap. Starters swap only within their position; the 6th man and bench swap at any position.
- **Trades.** A trade = buying a player not in the Round base; sales and buy-backs are free. A new team has
  unlimited trades in its first Round. Limit 4 per Round, max 4 per club, budget 100 (`game_settings`).
- **Reset** (`src/engine/reset.ts`) today either keeps teams with their players or deletes them; it already keeps
  raw box scores and deletes only the engine's derived rows (`players_performance`, `players_statistics`, scores,
  ranks), which the run recomputes Turn by Turn. Chris's rule "no player performances are deleted" is met by the
  raw box scores (`elg_player_game_stats`) staying.
- Round reminders default to off (`users.round_reminders = false`); simulated users keep them off.

## Approaches

1. **Script in the project using the app's own code (chosen by Chris).** A Node script (`npm run sim`), no server
   needed. Team moves through the shared rules, saves through the same save function as the route, locks and
   completions through the engine SQL. Minutes for a season. Skips HTTP (covered by e2e).
2. **Drive the running app over HTTP.** Real routes end to end, but 12 sign-ins in a row hit the auth limiters,
   the dev server's ticker fights the script, and it is far slower.
3. **Plain SQL like the dry-run setup.** Fastest, but teams go straight into tables and skip the rules, which
   defeats testing trades and swaps.

## The design

### The skill

`.claude/skills/f27-season-sim/SKILL.md`, triggered by "simulate the season", "run the simulation", "play the
season to the current Round" and similar. Steps:

1. Chris's OK (it rewrites local game data).
2. Backup with the dry-run's `backup.mjs` to `C:/Claude Code/fantasy27-backups/fantasy27-<date>-before-sim.dump`.
3. `npm run sim` (it syncs new games and box scores first). It prints a report per Round and a summary.
4. With the dev server up, Chris browses as any simulated user (password in a file in the OS temp folder) or as
   admin.
5. Restore the backup only if Chris asks.

The same run can also start from the admin panel (below), without the backup.

The dry-run skill stays as it is (it tests the live, in-browser lock of one Round); the new skill links to it.

### The run (`npm run sim`)

Guards first: refuses unless the database host is localhost, `NODE_ENV` is not production, and nothing listens on
the API port (the ticker would be running). Seeded random (`--seed`, default fixed) so a run can be repeated.

1. **Reset.** `resetSeason` with a new `emptyTeams` mode: results, ranks, performances, statistics, live snapshots
   and reminder logs of the season go (as today); prices back to `initial_value`; Rounds/Turns UPCOMING; game on
   Round 1 Turn 1 Trades open. Every userteam of the season stays but is emptied: slots deleted, `budget` and
   `bank` = the game budget (100), captain null, default formation, `first_saved_at` and `joined_round_id` null,
   `version` bumped. A never-saved team again, so Round 1 has unlimited trades.
2. **Users and teams** (first run only; later runs reuse them). Users `sim01…sim10@example.com`: random first and
   last names from a built-in list, role USER, ACTIVE, verified, terms accepted, reminders off, one shared random
   password (argon2id, as the app hashes) written to a file in the OS temp folder, never printed. Two teams per
   user and per admin through the same code as "Create team", with random unique names (`teamNameKey`) and random
   favourite clubs. Admin accounts get teams only.
3. **Times.** The original `turns.lock_at` and `elg_games.tip_off_at` of the season are kept in a scratch table.
   Before a Turn's open phase, that Turn's `lock_at` moves to now + 1 hour and its games' tip-offs just after it;
   later Turns and Rounds move after that, so nothing locks by itself. Games of earlier Turns of the same Round
   keep tip-offs in the past (they played). At the end every original time goes back.
4. **Each Turn, in order:**
   - **Open phase.** Round 1 Turn 1: every team gets a random team (`randomFill`), a random allowed formation and
     a random captain, then saves. Later Round, Turn 1 (Trades open): each team sells 0–4 of its weakest players
     (lowest score in the last completed Round, inactive or injured players first) and buys replacements of the
     same position chosen with some randomness among players in good form it can afford and that keep the club
     limit, within the 4 trades; sometimes changes formation and captain. Turn 2+ (Substitutions open): for
     starters who haven't played yet and had a poor last Round, swap with a bench or 6th man who hasn't played
     yet (`applySwap`), sometimes a new captain among unplayed starters. Each move goes through the rules; a move
     they refuse is skipped. Then the save function.
   - **Lock.** `lockTurn` (snapshots).
   - **Games.** Set Check live scores (the box scores are final), as the ticker would.
   - **Completion.** Move the next Turn's lock into the future first, then `completeTurn`. After the Round's last
     Turn this completes the Round (final ranks, statistics, new prices) and opens the next Round.
   - **Checks** after each completed Turn and Round: scores and prices recomputed from raw stats against the
     engine, as the dry-run's `check-turn.sql` / `check-prices.sql` do. Any mismatch is reported.
5. **The end: where the real game stands** (Chris, 2026-12-18). Stops at the first Turn whose played games lack
   final stats; that Turn's open phase still runs (trades or swaps saved), then every original time goes back
   (none stays shifted) and engine caches are cleared. On 2026-12-18, after the sync picks up Round 18 Turn 1
   (played 2026-12-17): Round 18 Turn 1 completed, Round 18 Turn 2 Substitutions open, locking at its real time
   (17:30 UTC); from then the running dev server's ticker locks it and the live path runs on the real API. If the
   run happens after a Turn's real lock, that Turn locks as soon as the dev server starts, as it would in
   production. The report warns when a Turn whose lock has passed has games without final stats (sync not run).
6. **Report.** Per Round: teams saved, trades used, swaps, moves refused by the rules, saves refused by the save
   code (should be 0: a refusal means the client rules and the server disagree), check results, top 3. Then the
   summary, the password file path, and the users' emails.

### Players over time (Chris, 2026-12-18)

The game players were built once, in December, from today's rosters, so `players.team_code` and `active` describe
today: every `added_round_id` is null. Rounds 1–17 happened with different squads. Found in the data on 2026-12-18:

- **About 40 players joined after Round 1.** Their `elg_season_rosters.start_date` gives the Round they joined, and
  it matches their first box score. Their `initial_value` is already their price on joining (the official CR at
  each player's first Round).
- **Club switches:** 012597 MUN→TEL and 014220 ULK→PAR from Round 12; 008325 and 003527 (cut by DUB before the
  season) joined BAS (Round 12) and VIR (Round 14).
- **Players and coaches who left mid-season were not game players at all** (about 9 players, plus BAS's coach
  until Round 5 and MIL's until Round 10), because the build ran after they had gone. They have box scores but
  no row in `players` and no initial value.

**Departed players are in the simulation (Chris, 2026-12-18):** valid up to the Round they left, inactive after.
The run adds every roster member of the season whose roster rows all ended before today and who has no game player
row, once, as a real game player: club and position from the roster, inactive. Coaches are not added (see Coaches
below). On 2026-12-18 that is 8: Howard (BAS, Rounds 1–5), Sy (PAR, 2–10), Lauvergne (PAR, 1–11), Sima (PAM,
1–12), Konchar (OLY, 9–14), Russell (IST, 1–14), Anderson (DUB, 1–14), Cale (ASV, 1–15). They
stay afterwards as inactive game players, which is what the real game does with a player who leaves. They have no
initial value, so they show on the panel's Missing prices page; Chris enters each one's official value at his
first Round there (and adds them to `prisma/data/initial-values-E2026.csv`). Until a player has a price he stays
out of the market, and the run's report lists him. New arrivals not yet built (015573 BAR, 007853 OLY, ZAL coach
009314) are left to the panel's Build game players job, as in the real game.

**Coaches (Chris, 2026-12-18): when a club changes coach, only the name changes.** The head coach game player
belongs to the club for the whole season: same row, price, initial value, statistics, performances and place in
every team that holds him. Only the person (`player_code`, so the name and photo) changes. So:

- In the run, each club has one HC game player all season. Before each Round, its `player_code` is set to that
  Round's coach from the rosters (BAS: Galbiati in Rounds 1–5, then LAF; MIL: Poeta in 1–10, then LMQ; ZAL: ACX in
  1–16, then Sernius), and today's coach comes back at the end. No departed coach gets a row of his own.
- **This is also a change to the real game**, beyond the simulation: today the panel's Build game players job
  (`buildGamePlayers` in `src/game/builders.ts`) creates a new, unpriced HC row for a new coach and sets the old one
  inactive, so teams would be left holding an inactive coach. From now on, when a club's coach changes, the job
  moves the club's existing HC row to the new coach and changes nothing else. On 2026-12-18 that fixes ZAL (ACX →
  Sernius) the next time the job runs.

So before each Round's open phase, the run sets every game player's club and `active` to what the rosters say for
that Round (the roster row whose start/end dates cover the Round's first lock). A player not yet joined is inactive:
not in the market, and the engine gives him no performances, so no price change before he joins. The 11 players
set inactive and locked by hand stay inactive throughout. The engine then scores DNPs and "played" with the clubs
of that Round. At the end, `team_code` and `active` go back to their values before the run, the same way as the
times. A team that holds a player who switches clubs keeps him, even if that takes it over 4 from one club: the
rules allow a team to stay at that number but not to go above it (the case real managers will hit). The report
lists these cases.

### Two ways to start it (Chris, 2026-12-18)

The same run (one function in `src/sim/`) starts from either:

- **The command** `npm run sim` (used by the skill, which takes a backup first).
- **The admin panel**: a page of its own, **Season simulation**, under a new nav section **Testing**, with a
  **Run simulation** button that opens a confirmation dialog first.

Both record the run as a job of type `season-sim` (the `jobs` table already allows one running job per type, so
two runs can't overlap). While a `season-sim` job is running, the ticker skips its claims, so the dev server can
stay up during a panel run and its ticker never fights the simulation. A job that went stale (the runner's existing
stale rule, e.g. the dev server restarted mid-run) no longer pauses the ticker, and the next run first puts the
original times back. The run also syncs the season's games and box scores first (the sync parts the EuroLeague API
page already runs as jobs), so neither way needs a separate `npm run sync`.

**Where it is available.** Only with `ALLOW_GAME_RESET=true`, not on Vercel at all (no Preview either: a run takes
minutes and needs the local database), and only when the database host is localhost. Elsewhere the routes answer
404 and neither the nav section nor the page shows.

**The page** (built from the panel's existing pieces: `ConfirmDialog`, `JobProgress`, cards and tables as on Turn
control):

```
Testing › Season simulation

┌ Season simulation ─────────────────────────────────────────────┐
│ Plays the season from Round 1 to where the real game stands,   │
│ with 10 simulated users and both admins, 2 teams each.          │
│ Every run starts again from Round 1: all teams are emptied.     │
│                                                                 │
│ Now: Round 18 · Turn 2 · Substitutions open · 24 teams          │
│ Last run: 18 Dec 14:02, 3 min, finished                         │
│                                                    [Run simulation] │
└─────────────────────────────────────────────────────────────────┘
  While running: progress bar + "Round 7, Turn 2 completed", button disabled.

┌ Last run ──────────────────────────────────────────────────────┐
│ Round │ Turns │ Trades │ Swaps │ Refused │ Checks │ Leader       │
│ 1     │ 2     │ —      │ 31    │ 0       │ OK     │ Paint Wolves │
│ …                                                               │
│ Sign in as sim01…sim10@example.com; password in <temp file path>│
└─────────────────────────────────────────────────────────────────┘
```

**The dialog:** "Run the season simulation?" — "This resets the season to Round 1, empties every team (24 now),
and plays every Turn up to where the real game stands. It takes a few minutes and takes no backup: to keep today's
data, back it up first." Buttons: **Run simulation** (red) and **Cancel**. Then the job starts and the page shows
its progress; the report table fills in when it finishes.

### Code changes

- The save route's body becomes `saveTeam(userId, teamId, draft)` (in `src/userteams/`), called by the route and
  the simulation; the route keeps its HTTP answer. Same for team creation if its route holds the logic.
- `buildGamePlayers`: a club's coach change moves its HC row to the new coach (see Coaches), with tests (new coach,
  same coach, a club with no HC row yet, a locked HC row).
- `resetSeason` gets the `emptyTeams` mode; the Turn control Reset card offers it as a third choice next to
  keep/delete (Chris's call to keep or drop; see "Calls I made").
- `src/sim/` (decisions as pure functions over the rules' context, plus the runner) and `src/sim.ts` as the entry,
  like `src/sync.ts`; `"sim": "tsx src/sim.ts"` in `package.json`.
- `src/sim/admin-routes.ts` (`requireAuth` + `requireAdmin`): `GET /api/simulation` (allowed, current state, last
  job and its report) and `POST /api/simulation/run` (starts the job; 409 if one is running), both 404 where not
  allowed. The ticker's claims skip while a `season-sim` job is running.
- Panel: `web/src/pages/SimulationPage.vue`, its route, and the **Testing** nav section in `AppLayout.vue`,
  shown only where the API says it is allowed.
- Tests for the page (dialog, cancel, run, progress, report) and the routes (404 when not allowed, 409 when
  running, ticker skip).
- Tests: the pure decisions (sales, buys, swaps stay inside the rules on fake contexts), the `emptyTeams` reset
  (teams kept and emptied, initial values untouched, admins untouched), the save route unchanged after the move
  (existing userteams tests). CLAUDE.md and README get the command and the skill.

## Calls I made (Chris to check)

- The Turn control Reset card gets "empty every team" as a third choice next to keep and delete, since it is the
  same Reset.
- The reset empties every team of the season, including any Chris builds by hand while testing.
- "Weakest" = lowest score in the last completed Round (DNP = 0). Today's injury report isn't used: it describes
  December, not Round 3.
- If a run stops halfway (error, Ctrl+C), the scratch table of original times stays; the next `npm run sim` (or
  `npm run sim -- --restore-times` alone) puts the originals back before anything else.

- The Build job moves a locked HC row to the new coach too: the lock keeps the sync away from edited fields
  (price, position), but who coaches the club isn't one of them.
- The panel run takes no backup (the server may not have `pg_dump`, and a restore needs the skill anyway); the
  dialog says so.
- The panel button is a plain confirmation (as asked), not "type RESET" like the Reset card.
- The panel page is only for the local machine, not Vercel Previews (the Reset card allows Previews).

## Left to the builder

How the weakest players and buys are scored and randomized, as long as it stays within the rules and looks like
real managers; the name lists; how the times are shifted, as long as the originals come back exactly; how the
checks are shared with the dry-run skill.
