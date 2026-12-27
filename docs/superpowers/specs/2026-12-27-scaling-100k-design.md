# Fantasy Land at 100,000 teams: speed-up and scaling plan

Date: 2026-12-27. Status: stages 1 and 2a approved and built; the other stages are proposals waiting for approval.

## Goal

The app works well with more than 100,000 teams. Proposed targets, all to be measured:

| What | Target | Where it comes from |
|---|---|---|
| Saves | 200 per second, 95 of 100 under 1 second | Half of 100,000 teams saving in the last 8 minutes is about 104 per second; doubled for a rush |
| Draft changes | 2,000 per second, 95 of 100 under 0.5 seconds | About 10 changes per save |
| Open pages | 30,000 at once during live games | Assumption, Chris can change it |
| Lock of a Turn | under 10 seconds | The tick gives up after 30 seconds |
| Evaluation of a Round's last Turn | under 60 seconds | An admin waits for it, managers don't |

Not a goal now: several competitions at once, more than one region, a phone app.

## What was measured, and what it means at 100,000

"Straight-line" means today's time multiplied by the number of teams. It is an estimate, not a measurement.

| Part | Today | At 100,000 teams | Verdict |
|---|---|---|---|
| Draft changes and saves | 6,362 teams in 3 minutes: saves typically 3.4 s, 26 s over time | Fails first | One Node process is almost fully busy; the database is mostly idle |
| Lock | 0.94 s at 6,362 teams | About 15 s, straight-line; more on a Round's later Turns | Close to the 30 s limit |
| Evaluation with prices and ranks | 1.63 s at 3,346 teams | About 50 s, straight-line | Works, but slow |
| Calculating all ranks (read only) | measured on 101,792 copied rows | 0.8 s | Fine: the time goes into writing every row, not into calculating |
| Building all lineup snapshots (read only) | measured on 101,792 copied rows | 4.5 s | Can be cheaper |
| Open pages asking for the game state every 60 s | not measured | 500 requests per second at 30,000 pages | Every one reaches the server, because nothing may be cached by the CDN |
| Clearing cached data | looks through every Redis key | About 1,000 round trips or more with 100,000 drafts | Must change |
| Reminder emails | 50 per tick | About 72,000 in 24 hours with a cron each minute | Too few |
| Storage | 6,362 teams | About 18 GB per season, plus indexes | Fits the 50 GB of Prisma Postgres Pro; no partitioning needed |

## Approaches considered

### A. Make each request cheaper, then add servers (recommended)

Read shared data once instead of once per manager, send fewer queries per save, let the CDN answer what is the same
for everybody, and run several copies of the server. No new technology.

- For: removes the cause that was measured. A save stays certain: when the page says "saved", it is saved.
- Against: work in several places, each to be measured.

### B. Stream or queue the saves (Redis Streams, Vercel Queues) and write them in batches

The page puts the save in a queue and a worker writes it to the database a little later.

- For: absorbs a sudden rush.
- Against: the page can no longer say "saved", only "received". The checks (bank, trades, prices, lock) happen later, so
  a refusal reaches the manager after the lock, when nothing can be fixed. If the queue is lost, so are teams.
- It also doesn't help with the measured problem: the database is not the slow part. The same work would wait in a queue.

Decision proposed: not now. Look at it again only if the database itself becomes the limit after stages 1 to 3. In that
case the time of arrival, not of writing, must decide whether a save was before the lock.

**Where streaming and queues do fit:**

| Use | Tool | Stage |
|---|---|---|
| Unsaved drafts | Redis, as today. This is already the "intermediate step" for changes | exists |
| Reminder emails | A queue, sent in parallel batches | 2 |
| Live scores pushed to open pages | Server-sent events or WebSockets; not needed while scores refresh once a minute, the CDN is simpler and cheaper | later, if wanted |
| Loading 100,000 test teams | One bulk insert inside the database | 2 |

### C. A different engine (own servers in Go, Kafka, sharded database)

Leaves the stack, costs a rewrite, and 200 saves per second is well within what one PostgreSQL can do. Rejected.

## Stages

Each stage is approved, measured and merged on its own. A stage starts only when the one before is measured.

### Stage 1: cheaper changes and saves, with a repeatable test

1. **Load test of its own.** A separate local database `fantasy27_load`, restored from the backup taken just before the
   Round 7 step (5,876 teams). The test plays the same 3-minute period in its own process. First today's code,
   then the new one, with the same teams and the same random numbers. Chris's paused season is not touched and no reset to
   Round 1 is needed.
2. **Shared data once.** Players, clubs, rosters, the Round and its games are the same for every manager. Keep them in
   memory for 5 seconds for opening a team and for drafts. A save keeps reading prices and the lock fresh from the
   database, so nobody can buy at an old price or save after the lock.
3. **One read for many.** When a cached value runs out, only one request loads it again; the others wait for that one.
4. **Fewer round trips per save.** Today a save sends several statements one after another. Combine them into one
   parameterized statement, with the same checks (version, lock, bank).
5. **Database connections as a setting.** Today it is the driver's default of 10. Becomes `DB_POOL_MAX`.

Pass mark: the same load finishes inside the 3 minutes, no save refused, a typical save under 0.5 seconds.

| File | Change |
|---|---|
| `src/userteams/state.ts` | Shared, short-lived copy of players, Round and games for openings and drafts |
| `src/userteams/save.ts` | Drafts use the shared copy; the save becomes one statement |
| `src/userteams/routes.ts` | Opening a team uses the shared copy |
| `src/lib/cache.ts` | One load at a time per key; key prefix as a setting, so the test can't touch the real drafts |
| `src/lib/db-config.ts`, `src/db.ts` | `DB_POOL_MAX` |
| `src/load.ts`, `scripts/load-db-setup.ts` (new) | The load test and its database copy; refuse anything but a localhost `*_load` database |
| `package.json`, `.env.example` | Commands `load:setup` and `load`; names `LOAD_DATABASE_URL` and `DB_POOL_MAX` |
| `tests/`, `tests-db/` | Old price refused, save after the lock refused, two saves at once, one load per key, database guard |
| `CLAUDE.md`, `docs/architecture.md` | Short notes |

No new package, no migration. Commands: `npm run load:setup` (overwrites only `fantasy27_load`), `npm run load`, and the
usual checks.

Chris does: create the empty database `fantasy27_load` and add `LOAD_DATABASE_URL` to `.env`.

### Stage 1, changed: 100,000 users inside the simulation (Chris, 2026-12-27)

Chris: "i want you to add and control the new 100000users and their teams, when i click Continue during R7 T1". So the
simulation itself is the load test, and the separate `fantasy27_load` database is dropped for now.

**Where the game stands.** Round 7 Turn 1 is in Live games, and teams can only join while trades are open. The backup
`fantasy27-2026-12-27-round7-5876-teams.dump` has that Turn with Trades open. Restoring it loses only the Turn's moves of the
simulated teams and the 329 users added after it; Chris's own two teams were last changed before it.

**What happens on Continue** with 100,000 in the "New users" field:

1. The server adds 100,000 users with one or two teams each (about 150,000 teams), in bulk.
2. The simulation picks the 11 of every new team and the other teams' trades, with the app's rules.
3. In the time for teams every team opens, changes and saves through the app's own code, busier near the end.
4. The Turn locks once every team is complete. The simulation plays these teams on every later Continue too.

**With today's code** this would take over three hours (straight-line estimate): adding 63 minutes, deciding 56, changes
and saves 81. It would probably also fail: the list of users goes to the database as one value each, and one PostgreSQL
statement takes at most 65,535.

**Order**

1. The speed-up (points 2 to 5 above), and the simulation made ready for 100,000 users.
2. Restore the backup, add 329 users, Continue with 3 minutes: the same load as before, now on the new code.
3. Restore again, 100,000 users, Continue with 30 minutes (on average about 85 saves per second, about 170 in the last
   quarter).

**Files besides those of stage 1** (`src/load.ts`, `scripts/load-db-setup.ts`, their commands and the key prefix are not
needed)

| File | Change |
|---|---|
| `src/sim/load-users.ts`, `src/sim/names.ts` | Bulk adding with free names; one random password for all users added in bulk, only in the temp file |
| `src/sim/run.ts`, `src/sim/managers.ts` | Adding as the first part of Continue; teams found by a join, not a list of ids; deciding from shared data |
| `src/sim/liveness.ts` | Progress without 100,000 email addresses (it is rewritten several times per step) |
| `src/sim/period.ts` | Visits started from one schedule instead of about 150,000 timers |
| `src/sim/admin-routes.ts`, `web/src/pages/SimulationPage.vue`, `web/src/api/types.ts` | "New users" next to Continue, up to 100,000 |
| The simulation's tests, the season-sim skill, `CLAUDE.md` | Updated |

**Watch:** about 2 million Redis commands for that one step (79,113 in Round 7), so check the Redis plan's limit first.
A step that dies halfway keeps the teams already saved, as today.

### Stage 2: the engine at 100,000 teams

1. Multiply the teams in `fantasy27_load` to 100,000 and measure the lock, evaluation, ranks and rankings pages for real.
2. Rewrite `f27_lock_turn`, `f27_rescore_round` and `f27_rank` where the measurement says so: work out team values once,
   write each row once, skip rows that didn't change.
3. Give the lock its own time limit instead of the tick's 30 seconds.
4. Clear cached data by changing a version number in the key instead of searching all of Redis.
5. Deleting a team no longer moves up everyone below it at once; the next ranking does.
6. Rankings: page by rank instead of skipping rows; indexes for country and favourite club.
7. Reminders sent in parallel batches.

Needs one or two migrations (Chris approves and runs them). The file list follows after the measurement in step 1.

### Stage 2a: lock and scoring, measured (2026-12-27). Status: approved and built (migration `engine_speed`)

Measured with 155,618 teams on a copy in the disposable `fantasy27_test` database (Round 7), everything rolled back.
New and old functions gave identical scores, ranks, totals and lineups (hashes over every row), also with a third of the
teams benching a player between Turns.

| Part | Today | Prototype |
|---|---|---|
| Evaluation of a Turn | 59 s (62 s in the simulation) | 23 to 35 s |
| Lock of a Round's first Turn | 30 s on the copy (19 s in the simulation) | 26 s |
| Lock of a later Turn, nobody benched | 38 to 44 s | 21 s |
| Lock of a later Turn, a third benched a player | 102 s | 52 s |
| Closing the door alone (three status rows) | part of the lock | 0.01 s |
| Storing 10,000 lineups | part of the lock | about 1.1 s |

**Causes.** The evaluation runs the whole lock again (13 s) although every lineup is stored. Ranks write every Round row
twice and work out every team's value twice. The sorts spill to disk (`work_mem` 4 MB). In a later lock the database
expects one new lineup and picks a plan for one. What is left is writing 155,618 rows of about 1.1 KB.

**The tick stops a lock after 30 seconds and undoes it**, so at this size a later Turn's lineups would never be stored.

1. **Close first, store after.** The tick's transaction only sets the statuses. Then, outside it, lineups are stored in
   portions of 10,000 teams, then earlier points and ranks. Nobody can change a team in between: every save checks the
   status and the lock second in its own statement. New column `turns.lineups_at`: empty until all are stored, so the
   next tick carries on after a crash. `f27_complete_turn` still stores what is missing.
2. **Faster functions**: `f27_lock_turn`, `f27_rescore_round`, `f27_rank`, `f27_turn_userteam_scores`: only missing
   lineups, one write per row, values once, unchanged rows skipped, `work_mem` 64 MB for these functions.
3. **A Round's last Turn ranks once**, not twice (provisional, then final).

**Built, measured again** on the same copy (155,618 teams, a whole Round 7 and the first lock of Round 8, the new code
without fresh table statistics, its worst case). Scores, ranks, totals, lineups and prices identical at every step.

| Step | Old | New |
|---|---|---|
| Evaluate Turn 1 | 59 s | 24 s |
| Lock Turn 2, a third benched a player | 95 s | 54 s |
| Evaluate Turn 2 | 118 s | 43 s |
| Lock Turn 3, nobody benched | 62 s | 39 s |
| Evaluate Turn 3, the Round ends | 191 s | 49 s |
| First lock of the next Round | 32 s | 41 s |

The first lock of a Round is slower because of the portions, but no longer runs into the tick's 30 seconds: closing the
Turn takes about a millisecond, a portion of 10,000 teams 1.5 to 3 s.

**Full season** (31 Rounds of rows for every team, 5.6 GB): evaluating a Turn takes 41 s instead of 24 s. An index
`(userteam_id, round_id, score)` halved the season total (10 to 4.6 s) but left the evaluation at 40 s, so it was not added.

During the storing (about 20 to 50 s) another team's page shows its lineup of the lock before.

Files: a new migration `engine_speed`, `prisma/schema.prisma`, `src/engine/sql.ts`, `src/engine/tick.ts`,
`src/engine/reset.ts`, `src/sim/run.ts` (locks the same way), `tests-db/` (flow, scoring, ranking, tick),
`tests/engine.test.ts`, `CLAUDE.md`, `docs/architecture.md`. The migration is applied with `prisma migrate deploy`, never
`migrate dev`, which can offer to reset the database.

To check while building: a season's worth of Round rows (about 6 million), since the season total reads them all.

### Stage 3: many people on the pages

1. Public answers that are the same for everybody (game state, market, stats, rankings) may be kept by the CDN for a few
   seconds. Vercel caches a function's answer only without a `Set-Cookie` header and without `no-store`; today every
   answer has `no-store` and may set the CSRF cookie.
2. Fewer reads for signed-in pages: the live points of a team need about 8 queries each time.
3. A load test over real HTTP with sign-ins against several copies of the built server, on this PC.

### Stage 4: at the deploy

Pro plans are needed, whatever the code does:

| Service | Fact | Meaning |
|---|---|---|
| Vercel Hobby | Cron at most once a day | The game's tick needs Pro (once a minute) |
| Vercel Pro | Cron once a minute; functions up to 800 s | Enough for lock and evaluation |
| Prisma Postgres Pro | 5,000 pooled connections, at most 125 real ones; 10 million operations included, then $2 per million | Fewer queries per page also means a smaller bill |

The database, Redis and the functions must be in the same region: Redis is about 47 ms away from this PC today, and that
is most of a quiet change's time. A final load test runs on a Preview, with Chris's yes, since it costs money.

## Risks

- **An old price for up to 5 seconds** in an open team page right after a Round is evaluated. The save checks the fresh one
  and refuses with a clear message, as it does today.
- **A change in the save code** is the riskiest part. It gets its own tests on the real database, and the recount of
  teams, banks, trades and lineups is repeated after each load test.
- **This PC is not Vercel.** The numbers show the direction and the limits of one server, not the final capacity.

## Sources

- Vercel: https://vercel.com/docs/caching/cdn-cache, https://vercel.com/docs/cron-jobs/usage-and-pricing,
  https://vercel.com/docs/functions/limitations
- Prisma Postgres: https://www.prisma.io/pricing, https://www.prisma.io/docs/postgres/database/connection-pooling
  (read through a search summary; check again before ordering)
