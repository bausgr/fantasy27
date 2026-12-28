# Background tasks log

Everything in Fantasy Land that runs without someone waiting for it. **Rule: whoever adds, changes or removes one updates
this file in the same change** (and the go-live checklist below, if hosting is affected). Last checked against the code:
2026-12-28.

In short: **there is one ticker.** Everything automatic on the server hangs on it. The database schedules nothing (no
triggers, no `pg_cron`), and neither does Windows. If the ticker stops, no Turn is stored as locked and no live score comes in.

## 1. The ticker (automatic)

`src/engine/ticker.ts` starts it with the server (`src/server.ts`): one tick at once, then every **15 seconds**. A tick that
is still running isn't overlapped, and only one server at a time claims work (Postgres advisory lock). Nothing to do: a few
milliseconds. When a step fails, it goes to the server log and the other steps still run.

| # | What it does | When | Switch / setting | Code |
|---|---|---|---|---|
| T1 | **Locks the Turn** (status Live games) | At the Turn's lock time | – (the time is on Rounds and turns) | `tick.ts`, `f27_close_turn` |
| T2 | **Stores every team's lineup**, scores the Round's earlier Turns again | Right after T1; goes on after a crash | – | `sql.ts` `storeLineups` |
| T3 | **Live scores**, and the final stats after the grace period | Every 5 min while the game is locked | Game settings: live on/off, poll minutes (5), grace minutes (30) | `live.ts` |
| T4 | **Switches to Check results** | When every game of the Turn is final | – | `tick.ts` |
| T5 | **Round reminder emails** (opt-in), 50 per tick | From 24 h before a Round's first lock | Each user's account page; `BREVO_API_KEY` | `reminders.ts` |
| T6 | **Injury report** (basketnews) | Every 60 min while trades or substitutions are open | Injury scraper on/off (**off** on 2026-12-28), minutes (60) | `src/injuries/run.ts` |
| T7 | **Clean-up**: expired sessions, old email links, sign-ups unverified for 7 days | Every hour (clock in memory: also after a restart) | – | `cleanup.ts` |
| T8 | **Popularity**: the share of teams that hold each player (`players.picked_pct`) | Every hour (last run in `game_settings.popularity_at`) and right after T2 | **Refresh now** in the admin panel › Game players | `src/game/popularity.ts` |

**Paused during a season simulation:** T1–T6 are skipped while one runs or waits (the scratch schema `f27_sim` exists). T7 goes on, and so does T8, except while a simulation step is at work (the simulation refreshes it after its own locks).

**Off switch:** `ENGINE_TICKER=off` in the environment. It is always off on Vercel and in tests.

**Players can't cheat a late tick:** every request checks the lock time itself, to the second.


## 2. Not automatic (someone must press, in the admin panel)

They run in the background as jobs with a progress bar (`src/jobs/runner.ts`, table `jobs`, one of each type at a time), but
**nothing starts them by itself**. A job without an end after 10 minutes (simulation: 60) is marked failed.

| Job | Started from | Needed for the game? |
|---|---|---|
| **Complete Turn** (scores, ranks; last Turn: prices) | Turn control | **Yes, after every Turn** |
| **Fetch from EuroLeague**: clubs, rosters, schedule, stats | EuroLeague API page, Raw pages, or `npm run sync` | **Yes, regularly**: changed dates and new players come in no other way |
| Check for new players | Missing prices | Yes, while trades are open |
| Build Rounds and Turns / Build game players | Rounds and turns / Game players | After schedule or roster changes |
| Get EuroLeague news | News | No |
| Fetch live scores / Re-fetch final stats | Turn control | Only when T3 missed something |
| Update injuries (Run now) | Injuries | Only when T6 is off |
| Reset to Round 1, Season simulation | Turn control, Testing | Never in the real game |

**Database backups aren't automatic either.** Today they are made by hand.

## 3. Work after an answer

`src/lib/background.ts`: the account emails (verification, password reset, notices) go out after the page has its answer. On
Vercel both these and the jobs of section 2 stay alive through `waitUntil`, within the function's time limit.

## 4. In the browser

They need no deployment, but every open page asks the server, so they count towards the load.

| What | How often | Code |
|---|---|---|
| Game state (status strip, countdown) | 60 s with the tab visible; 5 s during a simulation | `useGameState.ts` |
| Team overview and other teams' pages, while games are on | 60 s | `useLiveReload.ts` |
| Unsaved team draft | 1 s after a change | `useTeamDraft.ts` |
| Admin: a running job / Simulation page | 2 s / 5 s | `JobProgress.vue`, `JobsPage.vue`, `SimulationPage.vue` |

## 5. Go-live checklist

**On this PC (the real game from Round 20)**
- [ ] The simulation is ended (else T1–T6 stay skipped).
- [ ] `npm run dev` or `npm start` runs, and its log says "Turn engine ticker running".
- [ ] The PC doesn't sleep. After a restart the app must be started again.
- [ ] Live scores on; injury scraper on, if wanted.

**On an always-on server**
- [ ] `npm start` under something that restarts it after a crash or a reboot.
- [ ] `ENGINE_TICKER` empty. With several servers, any of them may tick.

**On Vercel** (no background ticker there)
- [ ] `GET /api/cron/tick` called every minute. It runs one tick, T1–T8. Vercel recommends Schedules; Cron Jobs are a
      legacy feature (docs read on 2026-12-28). Every minute needs the Pro plan; schedules run in Production only.
- [ ] `CRON_SECRET` (16+ characters) set by Chris in Production. Check that the schedule sends it as `Authorization: Bearer …`;
      without it the route answers 401.
- [ ] The function's time limit covers T2: the lock took 76 s with 155,618 teams.
- [ ] Clocks kept in memory (T7, the reminders' pause) aren't reliable there: a new hourly task stores its last run in the database.
- [ ] A Vercel Daemon (a worker that is always on) is the alternative; it needs a Dockerfile and a start file.

**Everywhere**
- [ ] Someone completes every Turn and fetches the schedule and the rosters (section 2).
- [ ] A backup routine.

## Change log

- 2026-12-28: file created from the code: one ticker with seven tasks. Popularity noted as proposed.
- 2026-12-28: T8 (popularity) added; the list of all eight is also in `README.md` (Background tasks).
