# Season simulation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One run (`npm run sim` or the admin panel's Season simulation page) that resets E2026 to Round 1 and plays every Turn with final stats through the real rules and engine, with 10 simulated users plus both admins (2 teams each), ending where the real game stands.

**Architecture:** A `src/sim/` module: pure decision functions over the shared team rules, a "world" layer that puts each Round's squads, coaches and times in place and restores them, and a runner that drives the engine SQL (`lockTurn`, `completeTurn`) Turn by Turn. Saves go through a `saveTeam` function extracted from the save route. The runner is started as a `season-sim` job by a CLI entry and by an admin route; the ticker pauses while that job runs.

**Tech Stack:** TypeScript (strict), Express 5, Prisma 7 (PrismaPg), PostgreSQL, Vue 3 + Vite admin SPA, Vitest (node, web with Testing Library + MSW, db projects), `@node-rs/argon2`.

**Spec:** `docs/superpowers/specs/2026-12-18-season-simulation-design.md` (approved 2026-12-18). Read it before any task.

## Global Constraints

- Local only: the run refuses unless the database host is `localhost`/`127.0.0.1`/`::1`, `NODE_ENV` is not `production`, and `VERCEL` is unset. The panel routes additionally need `ALLOW_GAME_RESET=true`; elsewhere they answer 404.
- Never write `players.initial_value`; never delete or update `elg_*` rows except `elg_games.tip_off_at` (restored) and the live snapshot tables (as the Reset does).
- Never change users 1 and 2 (the admins) beyond creating their teams; never touch any user other than `sim01@example.com`…`sim10@example.com`.
- Every team change goes through `src/shared/team-rules.ts` and `saveTeam`; never insert `userteam_slots` directly.
- Every `turns.lock_at`, `elg_games.tip_off_at`, `players.team_code`, `players.active` and `players.player_code` changed by the run is restored exactly at the end (and at the start of the next run after a crash). Added departed players stay (inactive).
- Users: `sim01@example.com`…`sim10@example.com`, role USER, ACTIVE, verified, terms accepted, `round_reminders = false`, one shared random password (argon2id via `@node-rs/argon2` `hash`) written to `<os.tmpdir()>/f27-sim-password.txt`, never printed or logged.
- Game limits come from `game_settings` (today: budget 100, `trades_per_round` 4, `max_per_club` 4), never hard-coded.
- Job type `season-sim`, label `Season simulation (testing)`, stale after 60 minutes (other types keep 10).
- Never `v-html`; panel API calls only through `web/src/api/client.ts`; dynamic styles with object syntax.
- Commits: Conventional Commits in English on branch `feature/season-sim`, each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Chris approves every commit (global CLAUDE.md), so "Commit" steps mean: stage, show the summary, commit after his yes.

## Review Focus

- **A run that crashes halfway** (error, Ctrl+C, dev server restart under a panel run): the next run must restore times, clubs, active flags and coach codes from the scratch table before anything else, and the ticker must resume once the job is stale. Test in Task 7 (`restores a leftover scratch table first`).
- **A switch that puts a team over 4 players from one club:** the team must still save its later moves (the rules allow staying at the count), and the report counts the case. Test in Task 6 (`keeps a team over the club limit after a switch`).
- **Players with no price** (departed players before Chris enters values; new arrivals): never bought, listed in the report, no crash. Test in Task 6 (`never buys an unpriced player`) and Task 7.
- **A Turn whose lock has passed but whose games lack final stats** (sync not run, a postponed game): the run stops there, restores real times and warns; a POSTPONED/CANCELLED game (outcome not PLAYED) does not block completion. Test in Task 7 (`stops at the first Turn without final stats`).
- **A second start while a run is going** (button twice, CLI + panel): 409 from the jobs unique index, no second run. Test in Task 9.

---

### Task 1: Reset with three team modes (keep / empty / delete)

**Files:**
- Modify: `src/engine/reset.ts`, `src/engine/admin-routes.ts` (reset body), `web/src/pages/TurnControlPage.vue` (Reset dialog), `web/src/api/types.ts` if the body type lives there
- Create: `tests-db/prisma.ts` (a Prisma client on the test database), `tests-db/reset.test.ts`
- Test: `tests/engine-routes.test.ts` (reset block), `web/tests/turn-engine.test.ts` (reset dialog)

**Interfaces:**
- Produces: `type TeamsMode = 'keep' | 'empty' | 'delete'`; `resetSeason(db, options: { teams: TeamsMode }): Promise<ResetResult>`; `ResetResult` gains `teamsEmptied: number`. Route body `{ confirm: 'RESET', teams: 'keep' | 'empty' | 'delete' }` (default `'keep'`; `deleteTeams` is removed). `tests-db/prisma.ts` exports `testPrisma(): Db` (PrismaClient with `new PrismaPg(connectionConfig({ DATABASE_URL: testDatabaseUrl() }))`).

- [ ] **Step 1: Branch.** `git switch main; git pull; git switch -c feature/season-sim`.
- [ ] **Step 2: Write failing db test** `tests-db/reset.test.ts` › `empty mode keeps every team, empties it, budget and bank 100`: World with 1 Round, 2 Turns, two saved teams (one owned by an ADMIN user), a completed Turn 1 (`f27_complete_turn`), a player with `initial_value` 6.0 and `price` 7.2. Call `resetSeason(testPrisma(), { teams: 'empty' })`. Assert: `userteams` count unchanged; `userteam_slots` count 0; each team `budget = 100`, `bank = 100` (the game settings budget), `captain_player_id IS NULL`, `formation = '2-2-1'`, `first_saved_at IS NULL`, `joined_round_id IS NULL`, `version` bumped; `players_performance` empty; player `price = 6.0` and `initial_value = 6.0`; the admin user's row unchanged; `elg_player_game_stats` count unchanged; result `teamsEmptied = 2`.
- [ ] **Step 3: Run** `npm run test:db -- tests-db/reset.test.ts` → FAIL (`teams` not a known option).
- [ ] **Step 4: Implement** the `teams` option in `resetSeason`: `'delete'` = today's `deleteTeams`, `'keep'` = today's default, `'empty'` = delete the season's `userteam_slots`, then update every season team as asserted (budget/bank from `game_settings.budget`). Update the header comment.
- [ ] **Step 5: Run** the db test → PASS.
- [ ] **Step 6: Route and panel.** Update `tests/engine-routes.test.ts` reset cases to send `teams` (`'delete'` where they sent `deleteTeams: true`) and add `teams: 'bogus'` → 400. Body: `z.object({ confirm: z.literal('RESET'), teams: z.enum(['keep','empty','delete']).default('keep') })`; the job message names the mode ("24 team(s) emptied"). In the Reset dialog replace the checkbox with a radio group (legend "Teams", options "Keep teams and players", "Empty every team (100 credits)", "Delete every team"; default keep). Update `web/tests/turn-engine.test.ts` to pick "Empty every team" and assert the request body `{ confirm: 'RESET', teams: 'empty' }`.
- [ ] **Step 7: Run** `npm test -- tests/engine-routes.test.ts web/tests/turn-engine.test.ts` → PASS.
- [ ] **Step 8: Commit** `feat: Reset can empty every team (testing)`.

### Task 2: `saveTeam` and `createTeam` as functions

**Files:**
- Create: `src/userteams/save.ts`
- Modify: `src/userteams/routes.ts` (POST `/` and POST `/:id/save` call the new functions)
- Test: `tests/userteams.test.ts` (unchanged; must still pass)

**Interfaces:**
- Produces:
  - `createTeam(userId: number, body: { name: string; favouriteTeamCode: string }): Promise<{ id: number }>` — everything POST `/` does today, same errors (`Conflict`, `Validation`).
  - `saveTeam(userId: number, teamId: number, draft: Draft): Promise<{ version: number; evaluation: Evaluation }>` — everything POST `/:id/save` does up to and including `deleteDraft`, same errors; `RuleError` moves here (exported).
  - The routes keep parsing (`createTeamSchema`, `draftSchema`) and the HTTP answers (201 `{ id }`; `SaveResult` with `loadTeamState`).

- [ ] **Step 1: Run** `npm test -- tests/userteams.test.ts` → PASS (baseline).
- [ ] **Step 2: Move** the two route bodies into `save.ts` as above; the routes call them.
- [ ] **Step 3: Run** `npm test -- tests/userteams.test.ts` and `npm run typecheck` → PASS, no test edits needed.
- [ ] **Step 4: Commit** `refactor: team create and save as shared functions`.

### Task 3: Build game players moves a club's coach row

**Files:**
- Modify: `src/game/builders.ts` (`buildGamePlayers`, and `planGamePlayers` if the coach plan lives there)
- Test: `tests/builders-db.test.ts`

**Interfaces:**
- Produces: `BuildPlayersResult` gains `coachesMoved: number`. Rule: for each planned head coach (position `HC`) whose `playerCode` has no row, if the club already has an HC row (any `active`, locked or not) with another code, update that row's `playerCode` (and `active: true`) only; otherwise create as today. A moved row is not deactivated by the "gone" pass.

- [ ] **Step 1: Write failing tests** in `tests/builders-db.test.ts` › `coach change`: (a) club ZAL has HC row `ACX` (price 6.5, initial 6.0, locked); rosters have new coach `009314` for ZAL → the same row id now has `playerCode '009314'`, price/initial/locked unchanged, no new row, `coachesMoved 1`, `deactivated 0`; (b) same coach → no change; (c) club with no HC row → created as today; (d) a player (not HC) who changes club is still updated as today.
- [ ] **Step 2: Run** `npm test -- tests/builders-db.test.ts` → FAIL.
- [ ] **Step 3: Implement** the rule; the job's report line mentions moved coaches.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `fix: a coach change moves the club's coach row`.

### Task 4: `season-sim` job type and the ticker pause

**Files:**
- Modify: `src/jobs/runner.ts`, `src/engine/tick.ts`
- Test: `tests/jobs.test.ts`, `tests/engine.test.ts`

**Interfaces:**
- Produces: `'season-sim'` in `JOB_TYPES`, label `Season simulation (testing)`; `staleAfterMs(type: JobType): number` (60 min for `season-sim`, else `STALE_AFTER_MS`), used by `failStaleJobs` and `readJob` (stale message names the right minutes); `simulationRunning(db: DbClient, now?: Date): Promise<boolean>` (a RUNNING `season-sim` job started within its stale window) exported from `src/jobs/runner.ts`; `TickResult.skipped` becomes `'busy' | 'simulation'`.

- [ ] **Step 1: Write failing tests:** `jobs.test.ts` › `a season-sim job is stale only after 60 minutes` (running 30 min → still RUNNING; 61 min → FAILED); `engine.test.ts` › `the tick skips while a simulation runs` (fake db whose `job.findFirst` returns a RUNNING season-sim job started 1 min ago → `{ skipped: 'simulation' }`, no lock call) and `resumes when the simulation job is stale` (started 61 min ago → normal claims).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `runTick` checks `simulationRunning` inside the advisory-lock transaction before `tickClaims`; `describeTick` stays silent for `'simulation'`.
- [ ] **Step 4: Run** `npm test -- tests/jobs.test.ts tests/engine.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: season-sim job type; the tick pauses during a simulation`.

### Task 5: Seeded random and the managers' decisions (pure)

**Files:**
- Create: `src/sim/random.ts`, `src/sim/decide.ts`
- Test: `tests/sim-decide.test.ts`

**Interfaces:**
- Consumes: `Draft`, `TeamContext`, `TeamPlayer`, `evaluate`, `applyBuy`, `applySell`, `applySwap`, `applyFormation`, `applyCaptain`, `randomFill`, `emptyDraft`, `formationOf` from `src/shared/team-rules.ts`.
- Produces:
  - `createRandom(seed: number): () => number` (mulberry32, [0, 1)); `pick<T>(rand, items: readonly T[]): T`.
  - `type Form = ReadonlyMap<number, number>` (player id → last completed Round score; missing = 0).
  - `interface Decision { draft: Draft; moves: number; refused: number; trades: number; swaps: number }`.
  - `initialTeam(draft: Draft, ctx: TeamContext, rand): Decision` — `randomFill`, then a random allowed formation, then a random starter as captain.
  - `tradeTeam(draft: Draft, ctx: TeamContext, form: Form, market: readonly TeamPlayer[], rand): Decision` — sells k (random 0…`ctx.tradesLimit ?? 4`) lowest-form players (inactive ones first), buys for each sold slot a same-position player from `market` weighted toward higher form (random among the top 8 affordable ones the rules accept), sometimes (p 0.2) a new formation, then a captain among the starters with the best form (random among top 3).
  - `swapTeam(draft: Draft, ctx: TeamContext, form: Form, rand): Decision` — for each starter not in `ctx.played` whose form is in the team's bottom third, tries `applySwap` with the best-form unplayed SIXTH/BENCH player the rules accept; sometimes (p 0.3) a new captain among unplayed starters.
  - Every move goes through an `apply*` function; a refused move increments `refused` and is skipped. The result must have `evaluate(draft, ctx).errors` empty.

- [ ] **Step 1: Write failing tests** with a fake context helper (`ctx(status, players, saved?, played?)`, 3+ clubs, enough G/F/C/HC, prices 4.0–12.0): `initialTeam fills a valid team within budget`; `the same seed gives the same team`; `tradeTeam uses at most tradesLimit trades and keeps the bank >= 0`; `tradeTeam never buys an inactive or unpriced player`; `tradeTeam never goes above maxPerClub`; `keeps a team over the club limit after a switch` (saved team already has 5 from one club; a trade elsewhere still evaluates without errors); `swapTeam never moves a player in ctx.played`; `swapTeam keeps starters within position (6th man and bench any position)`; every result `evaluate(...).errors` is `[]`.
- [ ] **Step 2: Run** `npm test -- tests/sim-decide.test.ts` → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: simulated managers' team decisions`.

### Task 6: The world: squads, coaches, departed players, times, scratch state

**Files:**
- Create: `src/sim/world.ts`
- Test: `tests-db/sim-world.test.ts` (extend `tests-db/helpers.ts` `World` with `roster(playerCode, teamCode, type, start, end, position?)` and an `elg_players` row helper if missing)

**Interfaces:**
- Produces (all take `db: Db`, `season: string`):
  - `saveOriginalState(db, season): Promise<void>` — `CREATE TABLE IF NOT EXISTS sim_saved_state (kind text, key text, value text, PRIMARY KEY (kind, key))`, then stores (if not yet stored) every Turn's `lock_at`, every season game's `tip_off_at`, every game player's `team_code`, `active`, `player_code` (key = player id).
  - `restoreOriginalState(db, season): Promise<boolean>` — writes them all back, drops the table; `false` if there was no table.
  - `addDepartedPlayers(db, season): Promise<{ added: string[] }>` — roster members (type `J` only) whose stints all ended before now and with no game player: create game player, club and position from the latest stint (roster position 1/2/3 → G/F/C; missing → skip and list), `active false`, `price null`, `initial_value null`, not locked. Coaches are never added.
  - `applyRoundSquads(db, season, roundNumber): Promise<{ switched: number; coachesSwapped: number }>` — date = the Round's first `lock_at` from the saved originals; each game player: the stint covering the date (start ≤ date < end) sets `team_code` and `active = true`; none → `active = false`; rows that were inactive AND locked at the start stay inactive. Each club's HC row: `player_code` = that Round's coach stint for the club (if any, and if no other game player row has that code).
  - `openTurn(db, turnId): Promise<void>` — this Turn `lock_at = now() + 1 hour`, its games' tip-offs `lock_at + k minutes`; every later Turn of the season `lock_at` from `now() + 1 day`, spaced 1 hour, their games after each; the Round's earlier Turns' games keep tip-offs in the past (`now() - 1 hour` or earlier, in original order).
  - `markTurnPlayed(db, turnId): Promise<void>` — this Turn's games' tip-offs to the past (original order), so their clubs count as played.

- [ ] **Step 1: Write failing db tests:** `saves and restores times, clubs, active and coach codes exactly`; `applyRoundSquads: a switcher has his old club before the switch Round and his new club from it`; `a player not yet joined is inactive, joined is active`; `a hand-locked inactive player stays inactive`; `the club's coach row shows that Round's coach and today's after restore`; `addDepartedPlayers adds departed players inactive and unpriced, never coaches, once`; `openTurn: the Turn's lock is in the future and no later Turn locks before it`; `restoreOriginalState returns false without a table`.
- [ ] **Step 2: Run** `npm run test:db -- tests-db/sim-world.test.ts` → FAIL.
- [ ] **Step 3: Implement** with parameterized `$executeRaw`/`$queryRaw` only.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: simulation world state (squads, coaches, times)`.

### Task 7: Managers, checks and the runner

**Files:**
- Create: `src/sim/managers.ts`, `src/sim/checks.ts`, `src/sim/run.ts`, `src/sim/names.ts` (first/last names and team-name words), `src/sim.ts` (CLI)
- Modify: `src/engine/sync-routes.ts` (export `seasonClubs`), `package.json` (`"sim": "tsx src/sim.ts"`)
- Test: `tests-db/sim-run.test.ts`, `tests/sim-guard.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6; `lockTurn`, `completeTurn`, `clearEngineCaches` (`src/engine/sql.ts`); `teamSetup`, `buildContext`, `savedDraft`, `findOwnTeam`, `loadPlayers` (`src/userteams/state.ts`); `syncGames`, `syncGameResults`, `syncRosters`, `syncStats`, `seasonClubs`; `startJob`.
- Produces:
  - `simulationAllowedHere(env = process.env): { ok: true } | { ok: false; reason: string }` — database host (from `connectionConfig(env)`) is localhost/127.0.0.1/::1, `NODE_ENV !== 'production'`, `VERCEL` unset.
  - `ensureManagers(db, season, rand): Promise<{ users: number[]; created: number; passwordFile: string | null }>` — creates the sim users if missing (password file only when created), then for users `[1, 2, ...sim ids]` creates teams up to 2 with `createTeam` (random unique names, random season club).
  - `checkTurn(db, turnId): Promise<{ teams: number; mismatches: number }>` and `checkRoundPrices(db, roundId, pricesBefore: Map<number, number>): Promise<{ players: number; bad: number; belowFloor: number }>` — ports of the dry-run's `check-turn.sql` / `check-prices.sql` (recount from `elg_player_game_stats`, win bonus +10% of |PIR|).
  - `interface SimRoundReport { round: number; turns: number; teamsSaved: number; trades: number; swaps: number; refusedMoves: number; refusedSaves: number; overClubLimit: number; checks: 'OK' | string; leader: string | null }`; `interface SimReport { rounds: SimRoundReport[]; endedAt: { round: number; turn: number; status: string }; unpriced: string[]; departedAdded: string[]; warnings: string[]; users: string[]; passwordFile: string; seed: number }`.
  - `runSimulation(db, api: EuroleagueApi, options: { seed: number; sync: boolean; report: JobReport }): Promise<SimReport>`.
  - `src/sim.ts`: checks `simulationAllowedHere`, then `startJob(prisma, 'season-sim', undefined, run, { background: (t) => t })`-style awaiting the job, prints progress lines and the report table; exit code 1 on failure. `--seed N` (default 27), `--restore-times` (only `restoreOriginalState`, then exit).

- [ ] **Step 1: Write failing tests:** `tests/sim-guard.test.ts` › localhost/127.0.0.1/::1 allowed; any other host, `NODE_ENV=production`, or `VERCEL=1` refused. `tests-db/sim-run.test.ts` (set `process.env.DATABASE_URL = testDatabaseUrl()`, delete `DATABASE_URL_POOLED`, blank `REDIS_URL`/`KV_URL`, then dynamic-import `src/sim/run.ts`; `sync: false`; World: 2 admins, 3 Rounds × 2 Turns, 4 clubs with G/F/C/HC players and box scores for Rounds 1–2 only, a switcher in Round 2, a departed player after Round 1, a coach change in Round 2): `plays every Turn with final stats and stops at the first without` (Rounds 1–2 completed, Round 3 Turn 1 Trades open; report.endedAt matches); `creates 10 sim users once and 2 teams for each of the 12 users` (second run: still 10 users, 24 teams); `every saved team breaks no rule` (refusedSaves 0; per Round trades_used ≤ 4); `Turn 2 swaps never move a Turn 1 player`; `scores and prices match the checks` (mismatches 0, bad 0, belowFloor 0); `restores times, clubs, active and coach codes exactly`; `restores a leftover scratch table first` (create one with a shifted lock before the run → the original comes back); `stops at the first Turn without final stats` and warns when that Turn's original lock has passed; `a POSTPONED game does not block completion`; `initial values and elg_ stats are unchanged`; `a late joiner's price equals his initial value when he joins` (no DNP −0.1 before); `never buys an unpriced player` (departed player without price never in any slot).
- [ ] **Step 2: Run** `npm test -- tests/sim-guard.test.ts` and `npm run test:db -- tests-db/sim-run.test.ts` → FAIL.
- [ ] **Step 3: Implement** `runSimulation` in this order: guard → `restoreOriginalState` (leftover) → if `sync`: games + results, rosters, stats (report 0–10%) → `resetSeason({ teams: 'empty' })` → `addDepartedPlayers` → `ensureManagers` → `saveOriginalState` → for each Round/Turn in order: `applyRoundSquads` (Turn 1 only), `openTurn`, decisions + `saveTeam` per team (Round 1 Turn 1 `initialTeam`; other Turn 1 `tradeTeam`; Turn 2+ `swapTeam`; form from `players_statistics` of the last completed Round), stop here if any PLAYED game of the Turn lacks `stats_synced_at`; else `lockTurn`, set `CHECK_LIVE_SCORES` (as the ticker's conditional update), `markTurnPlayed`, snapshot prices if last Turn, `completeTurn`, `checkTurn` (+ `checkRoundPrices` after a Round) → `restoreOriginalState` → `clearEngineCaches` → report (progress 10–100% by Turn). On any error: `restoreOriginalState`, rethrow. Report the per-Round `overClubLimit`, `unpriced` and `warnings`.
- [ ] **Step 4: Run** both test commands → PASS.
- [ ] **Step 5: Commit** `feat: npm run sim plays the season to where the real game stands`.

### Task 8: Admin routes

**Files:**
- Create: `src/sim/admin-routes.ts`
- Modify: `src/create-app.ts` (mount `/api/simulation`)
- Test: `tests/sim-routes.test.ts`

**Interfaces:**
- Produces: `simulationPanelAllowed(env = process.env): boolean` = `ALLOW_GAME_RESET === 'true'` and `simulationAllowedHere(env).ok`. Routes (`requireAuth`, `requireAdmin`):
  - `GET /api/simulation/allowed` → `{ allowed: boolean }` (always 200 for admins; the nav uses it).
  - `GET /api/simulation` → `{ state: { round: number | null; turn: number | null; status: string; teams: number }, lastJob: Job | null }` (`lastJob.result` is the `SimReport`); 404 when not allowed.
  - `POST /api/simulation/run` → 202 with the job (`startJob(prisma, 'season-sim', req.user.id, (report) => runSimulation(prisma, engineApi(), { seed: 27, sync: true, report }))`); 409 while one runs; 404 when not allowed. Body none.

- [ ] **Step 1: Write failing tests** (fake Prisma as in `tests/engine-routes.test.ts`, `runSimulation` mocked): non-admin 403; `allowed` false without `ALLOW_GAME_RESET` and with a non-local `DATABASE_URL`; GET/POST 404 when not allowed; POST 202 creates a `season-sim` job; second POST while running → 409.
- [ ] **Step 2: Run** `npm test -- tests/sim-routes.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: season simulation admin routes`.

### Task 9: Season simulation page and Testing nav section

**Files:**
- Create: `web/src/pages/SimulationPage.vue`
- Modify: `web/src/router.ts` (route `simulation`, title "Season simulation"), `web/src/components/AppLayout.vue` (Testing section, shown when `GET /api/simulation/allowed` says so), `web/src/api/types.ts` (`SimReport`, `SimRoundReport`, `SimulationState`)
- Test: `web/tests/simulation.test.ts`

**Interfaces:**
- Consumes: Task 8 routes; `ConfirmDialog` (`v-model:open`, `title`, `message`, `confirmLabel`, `busy`, `error`, `@confirm`), `JobProgress` (`jobId`, `label`, `@finished`), `useSubmit`, `api`.
- Produces: the page as sketched in the spec ("The page" and "The dialog"): intro card with state line, last run line and **Run simulation** (`btn-danger`); `ConfirmDialog` title `Run the season simulation?`, message exactly the spec's dialog text with the live team count, confirm label `Run simulation`; while running `JobProgress` and the button disabled; a **Last run** table (columns Round, Turns, Trades, Swaps, Refused, Checks, Leader; caption; `scope="col"` headers) plus the sign-in line (emails range and password file path) and any warnings/unpriced players. On load, a RUNNING job resumes its progress.

- [ ] **Step 1: Write failing tests** (MSW): `the Testing link shows only when allowed`; `Run simulation opens the confirmation and Cancel sends nothing`; `confirming starts the job and shows its progress, the button disabled`; `a finished run shows the report table and the sign-in line`; `a 409 shows the error in the dialog`.
- [ ] **Step 2: Run** `npm test -- web/tests/simulation.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `<script setup lang="ts">`, typed `defineProps`/`defineEmits` where needed, no `v-html`.
- [ ] **Step 4: Run** → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat: Season simulation page in the admin panel`.

### Task 10: Skill and docs

**Files:**
- Create: `.claude/skills/f27-season-sim/SKILL.md`
- Modify: `CLAUDE.md` (What this is, Commands, Rules and gotchas: coach rule, `sim_saved_state`, the ticker pause), `README.md` (the command), `docs/architecture.md` (new routes), `.claude/skills/f27-dry-run/SKILL.md` (one line pointing to the new skill)

- [ ] **Step 1: Write the skill**: frontmatter description with the triggers from the spec; steps 1–5 of the spec's "The skill"; the backup command `node .claude/skills/f27-dry-run/scripts/backup.mjs "C:/Claude Code/fantasy27-backups/fantasy27-<YYYY-MM-DD>-before-sim.dump"`; how to read the report; the panel alternative; recovery `npm run sim -- --restore-times`; "things that look like bugs but aren't" (Round 18 locking at its real time, departed players on Missing prices, teams over the club limit after a switch).
- [ ] **Step 2: Update the docs** listed above.
- [ ] **Step 3: Commit** `docs: season simulation skill and notes`.

### Task 11: Verify and a real run

- [ ] **Step 1: Verify** per global CLAUDE.md: a haiku subagent runs `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db`, `npm run build`; then `security-reviewer` and `qa-agent` in parallel with only the project path and a scratchpad report path. Summarize to Chris; fix only after his OK.
- [ ] **Step 2: Real run, after Chris's yes:** backup (skill step 2), `npm run sim`, read the report (refusedSaves 0, checks OK, ended at Round 18 Turn 2 Substitutions open or wherever the real game stands), start the preview and screenshot the panel page and a simulated user's team page.
- [ ] **Step 3: PR** after Chris's yes: push `feature/season-sim`, open the PR.
