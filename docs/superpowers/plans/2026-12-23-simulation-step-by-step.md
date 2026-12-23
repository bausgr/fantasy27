# Season simulation, step by step (plan)

Agreed with Chris on 2026-12-23. Goal: a fully functional app that shows correct data, checked together Round by
Round. Each step is checked by Chris before the next one starts.

Status: step 1 is pull request bausgr/fantasy27#21. Step 2 approved 2026-12-23, built on `feature/sim-own-team`. Steps
3-5 each need a file list and Chris's approval first. No simulation run between steps 2 and 3: without pauses Bausada1
would stay empty all season.

## Decisions

- 10 simulated users for now, plus the accounts already in the database. Larger runs (100, 1,000, 10,000, 100,000
  users) are postponed. They test the amount of user and team data, not website visitors. The two largest would need
  batch saving, because today every team is loaded, decided and saved one at a time.
- Every account has two teams, Chris's included. Teams are emptied at the reset, start with the initial budget and
  have unlimited trades in Round 1. Only players available in a Round take part in it.
- Chris plays Bausada1 himself: the simulation never touches it. If he changes nothing, it keeps its lineup. The
  simulation plays his second team.
- Every run starts at Round 1 Turn 1, Trades open, and ends where the real game stands.
- Pauses: wait for Chris's "go" at every Trades open and Substitutions open; about 20 seconds in the locked phase.
- Stopping early keeps the game at that Round, so a new session can continue. Starting again from Round 1 is a
  separate choice.
- Imported player performances are never deleted. Results of later Rounds are only hidden during a simulation.
- Injuries: only the latest report is stored, so everyone shows as Ready during a simulation.
- Design fixes during a run go in only while the game is paused, on their own branch.
- A new database backup and Chris's OK before every reset.
- Two Chrome tabs for Chris: player app (http://localhost:3000) and admin panel (http://localhost:3000/admin/).

## What today's simulation lacks (read in the code, 2026-12-23)

- It plays every admin's teams, so it would overwrite Bausada1 (`src/sim/managers.ts`, `src/sim/run.ts`).
- Only admins and the sim users get teams, not every account.
- It has no pauses, and after a stop it can only start again from Round 1.
- Home (Leaders), Market averages, the player pop-up, Stats, Standings and Schedule read every game played in the real
  season, whatever Round the simulation has reached.

## Steps

1. Correct data: pages show only what had happened by the simulated Turn.
2. Chris's control: the simulation never touches Bausada1, and every account gets two teams.
3. Pauses and resuming, also from a new session.
4. Play Rounds 1-3 together and fix what we find (backup and Chris's OK before the reset).
5. Continue to the real current Turn.

## Step 1 in detail

Rule: while a simulation is in progress, a game counts as played only once its Turn reaches Check live scores. Until
then it is an upcoming game without a score. Everyone shows as Ready. Nothing is deleted, and outside a simulation the
pages work as before.

| File | Change |
|---|---|
| `src/game/sim-view.ts` (new) | The rule, in one place |
| `src/public/game-routes.ts` | Home: Leaders and game scores |
| `src/public/market-routes.ts` | Market averages and player pop-up |
| `src/public/stats-routes.ts` | Stats, Standings and Schedule |
| `src/userteams/state.ts` | Player availability |
| `tests/sim-view.test.ts` (new) | The rule, and no change outside a simulation |
| `tests-db/sim-view.test.ts` (new) | Each page's data partway through a season, on the test database |
| `CLAUDE.md`, `docs/architecture.md` | Short note on the rule |

Existing tests may need small updates where their fake database lacks the new check. Still to check: Lineups and the
"hot" player marks; ask Chris first if they need another file.

Checks: type check, lint, tests, test-database tests, build, then the security and QA reviews. No new packages, no
migration, no change to the game data. Branch `feature/sim-correct-data` in its own worktree, from the latest `main`.
Ask before any commit or push.
