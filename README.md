# Fantasy Land (fantasy27)

The game is called **Fantasy Land**; the repository, the database and other internal names stay `fantasy27`. Logo files: `design/mockups/logo/final/`.

Syncs EuroLeague data from the unofficial `https://api-live.euroleague.net` API (and, while games are on, the live numbers from `https://live.euroleague.net`) into a local PostgreSQL database (`fantasy27`): teams, players and head coaches, season rosters, games (with tip-off times, scores and overtimes) and per-game player stats, into `elg_*` tables. An admin panel shows and edits all of it and runs the fantasy game's setup: game settings, Rounds and Turns, game players with prices and availability, news and prizes. A Nuxt player app in front has the game shell (home with the lock countdown, Leaders, the Round's games and news; news, rules, prizes and contact pages; a status strip and navigation on every page), player accounts (sign-up with email or Google, email verification, sign-in, password reset, the account page), Classic team management, the Turn/Round engine (the automatic lock, live scores, Turn and Round completion, rankings and price changes), and the Stats, Lineups, Schedule and Standings pages, with availability from an injury report the server checks every hour by default.

Stack: TypeScript (strict), Node 26, Prisma 7 (PostgreSQL driver adapter), Zod, fast-xml-parser; API and admin panel: Express 5 + Vue 3 / Vite / Pinia / vue-router / Tailwind 4; player app: Nuxt 4 / Pinia / Tailwind 4 / nuxt-security; email: Brevo; Vitest (+ Testing Library and MSW), ESLint.

## Setup

1. `npm install` (also runs `prisma generate`).
2. Copy `.env.example` to `.env`: set `DATABASE_URL` to your local Postgres, database `fantasy27`; for the apps also `JWT_SECRET` (≥ 32 characters) and, locally, `DEMO_LOGIN=true`. Email and Google sign-in are optional locally (see Player accounts).
3. `npx prisma migrate dev` creates the `fantasy27` database if it is missing and applies the migrations.
4. `npm run db:seed` creates the admin login `admin@example.com` / `admin123`. That public password only works against a database on localhost: for any other database (Vercel Preview/Production) the seed refuses to run unless `SEED_ADMIN_PASSWORD` (12+ characters) is set, and uses that.

## Sync

```powershell
npm run sync
```

```powershell
npm run sync -- --season E2025
```

Steps, in order:

1. **Teams**: `GET /v2/competitions/E/seasons/{season}/clubs` → upsert `elg_teams`.
2. **Rosters**: `GET …/clubs/{code}/people` for every club → keep players (`J`) and head coaches (`E`) → upsert `elg_players` and `elg_season_rosters` (one row per stint, keyed by the API's `externalId`).
3. **Games**: `GET /v1/schedules?seasonCode={season}` (XML) → upsert `elg_games`.
4. **Game results**: `GET /v2/competitions/E/seasons/{season}/games` → fill `tip_off_at` (UTC), `local_time_zone`, `home_score`/`away_score` (null until played), `overtimes`, `home_ot_points`/`away_ot_points` (points in overtime, from `partials.extraPeriods`) and `game_status` on existing, unlocked games. A failure here is listed with the other problems and does not stop the stats step.
5. **Stats**: for games with `played = true` and `stats_synced_at IS NULL` only, `GET /v3/competitions/E/seasons/{season}/games/{game}/stats` → upsert `elg_players` and `elg_player_game_stats`, then set `stats_synced_at`. A game with no stats yet (HTTP 204 or 404) is retried on the next run.

One failing club, game or malformed schedule row never stops the others: it is logged, listed at the end, retried on the next run, and the command exits with code 1.

The sync is repeatable: every write is an upsert, and stats are fetched once per game. Requests go one at a time with `REQUEST_DELAY_MS` (default 1000) between them; 429, 5xx and network errors are retried up to 3 times with backoff (honouring `Retry-After`). Every API response is validated with Zod; an unexpected shape is reported with the field path (for the clubs list or the schedule it stops the run, since nothing else can sync without them).

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | PostgreSQL connection string |
| `SEASON_CODE` | `E2026` | Season to sync; `--season` overrides it |
| `REQUEST_DELAY_MS` | `1000` | Pause between API requests |

Turn engine variables: `ENGINE_TICKER` (`off` stops this server's ticker), `CRON_SECRET` (for `GET /api/cron/tick`), `ALLOW_GAME_RESET` (testing only: the panel's Reset to Round 1 page, in development or on a Preview), `TEST_DATABASE_URL` (`npm run test:db`).

The panel also reads `REDIS_URL` (optional): rate limits and the game settings cache use it when set. Without it they stay in memory in development, and the cache is off in production.

## Running the apps

```powershell
npm run dev
```

This starts two servers (`scripts/run-both.mjs`, output prefixed `[nuxt]` and `[api ]`):

- **Player app** (Nuxt) at http://localhost:3000: the address you open. It forwards `/api/*` and `/admin/*` to Express.
- **Express** (API and admin panel) at http://127.0.0.1:3001 (`PORT`; it listens on loopback only unless `API_HOST` says otherwise). Nuxt finds it through `API_ORIGIN` (default `http://127.0.0.1:3001`).

`npm run build` builds all three parts (admin SPA → `dist/web`, server → `dist`, Nuxt → `.output`); `npm start` runs the built Express and Nuxt servers the same way. `npm run dev:api` and `npm run dev:app` start one server each.

## Player app

Pages at http://localhost:3000, open to visitors and players: `/` (home), `/news` and `/news/<slug>`, `/rules`, `/prizes`, `/contact`. For signed-in players: `/create-team`, `/team`, `/team/<id>` (team overview) and `/team/<id>/roster` (Classic team management), `/rankings`, `/teams/<id>` (another team, read-only) and `/leagues/new` (create a league). Public too: `/leagues` and `/leagues/<id>`, `/stats`, `/lineups`, `/schedule`, `/standings`, `/injuries`.

- **Status strip** (every page): Round, Turn, the game status (trades open / live games / check results / substitutions open) and the time left until the Turn locks (open statuses only), TBC while the first tip-off time is not confirmed. While games are on it shows a live banner with a pulsing red dot ("LIVE · R16 · Turn 1 · 3 games on"); while the final scores are checked, a steady amber one. It reads `GET /api/public/game-state` every minute while the tab is visible. The status, current Round and Turn and the sponsor come from the admin game settings.
- **Home**: the countdown (or "Games on" while locked), Classic fantasy (create account / sign in, or the player's teams and "Create team"), Leaders of the last played night and of the last played Round, the current Round's games by Turn, the 3 latest news and the sponsor. Leaders use the base score: PIR plus 10% of |PIR| when the player's team won, rounded to one decimal (`src/game/scoring.ts`).
- **Classic teams**: up to 2 teams per player and season, each with a name (unique in the season) and a favourite team. A new team gets the budget plus the late-join credits for every Round already played before the Round it joins: the Round of its first save (until then the figure follows the current Round). Players are picked only while trades are open.
  - **Credits** work like a bank: a buy takes the player's current price, a sale gives his current price back, and the bank never goes below 0 (the page, the server and a database check all refuse it). Saved slots keep the player's current price.
  - **Trades** (trades open only): a trade is a new player bought, one who wasn't in the team at the start of the Round; up to `trades_per_round` per Round (the coach counts). Sales and buying back a Round player are free. A new team has unlimited trades in the Round it joined; an "unlimited trades" Round removes the cap.
  - **Substitutions** are free and unlimited whenever the game isn't locked: a starter swaps with a player of the same position, the 6th man and the bench swap at any position, and the formation and captain can change. Between Turns (substitutions open) there are no trades, and a player whose club has already played this Round can only make room for one who hasn't (benched, all his points of the Round count half). The captaincy can move to any starter who hasn't played; a captain who has already played then loses the double. Live games: no changes.
  - **Overview** (`/team/<id>`): the last Round's rank and points (the current Round's "so far" once it has some), the season total, the game status, "Manage team", and the team's rank in its main leagues: Global, the manager's country and the favourite club. Each opens the rankings of that league. **Personal leagues** lists the private and public leagues the team is in, with its place in each. The Trophy Cup comes later. The pencil changes the name or deletes the team: only while trades are open and after typing its name. A deleted team is only deactivated (`userteams.deactivated_at`): its row stays in the database but shows nowhere, and its name and place are free again.
  - **Builder** (`/team/<id>/roster`): court, 6th man, bench and coach, a CAP menu (pick the captain from the starting five), formation, Reset (empties all slots in the team's first Round while trades are open; later to the start of the Round while trades are open, otherwise to the saved team), Random team in the team's first Round, the market (most expensive first; search, position, club, max price) and a player pop-up (Info: next 5 games, a trend chart, last 5 and 10 averages, every Round in a table; Game: the result and how his fantasy points add up; with Captain, Substitute, Sell or Buy when allowed). Swap buttons work by keyboard and touch; mouse and pen can also drag a player onto another. Unsaved changes are kept on the server (Redis) until Save or the end of the status window; Save checks everything again and fails with "Your team changed on another device." if another device saved first.
- **Scores** (team page): while a Turn is locked, each player's Round points (captain ×2, bench ×0.5) in his name plate ("23.4 FPT"), re-read every 60 s while the tab is visible (also right after the lock, until the server has locked the Turn). A player who hasn't played yet shows his price and Turn instead; a player who didn't play shows 0, only once his game is final. Between Turns, players who played in Turn 1 keep their Round points. The home card shows the Round score (live Turn included) and the global rank.
- **Rankings** (`/rankings`): Global League, or one country or club (`?country=GR`, `?club=PAN`), by season or by Round (provisional until the Round is completed), search, 50 per page, my teams marked; each row opens that team at its latest lock (`/teams/<id>`), never its unlocked changes.
- **Leagues** (`/leagues`): leagues the players create themselves, Classic for now. The page lists the public ones, the biggest first, with a search. A private league is joined with a 10-character code that only its owner sees.
  - A team must be saved once to create or join one. A team can be in up to 20 leagues and create up to 5 of them; a player has one team in a league.
  - The league counts the points from its first Round on: the current one until it locks, or a later one. A team that joins later brings its points since that Round.
  - `/leagues/<id>` shows the ranking in total or by Round, 50 per page, with a search on team and owner. A private league, or a public one the admin has hidden, opens only for its members; anyone else reads "No league found."
  - The owner can rename it, change its size, move the first Round until it locks, make a new code, remove teams (they can't come back) and delete it. An owner who leaves is followed by the member who joined first.
- **Stats** (`/stats`): **Players**: the official EuroLeague Fantasy Challenge columns (FPT, CR, Plus = price − initial value, the PIR categories, missed field goals and free throws, minutes as mm:ss and the box score in whole numbers; head coaches get the result bands) plus a Last 5 sparkline and FPT per credit; filters for Rounds From–To, AVG/TOT, role, club, availability, max credits, minimum games and name. **Teams** (`/stats#teams`): 13 charts (points, rebounds, 2FG%/3FG%, pace, offensive and defensive rating, assists and turnovers per 100 possessions; possessions = FGA − OREB + TO + 0.44 × FTA) for the season or the last 3/5/10 Rounds, with a club highlight and a table view for screen readers. Everything comes from one season payload (`GET /api/public/stats/season`, every box score, cached 10 minutes, revalidated with an ETag) and is aggregated in the browser.
- **Lineups** (`/lineups`): the current Round's games by Turn; for each club the expected starting five (G, G, F, F, C: the most valuable players who aren't Out) and the bench, with the injury report's status.
- **Schedule** (`/schedule`): every Round's games by Turn (tip-off, TBC, final score, OT) with each side's key players; **Difficulty** (`/schedule#difficulty`): each club's next 5 opponents coloured by the FPT they allow per game to guards, forwards or centers.
- **Standings** (`/standings`): as on euroleague.net: W–L, Win%, PTS+/PTS− and +/− without overtime points, home, away, OT record, last 10, streak. Ties: head-to-head wins, then head-to-head point difference (only once every tied pair has played both games), then overall point difference, then points scored. Checked against the official table after Rounds 1–17 of 2026-27.
- **Rules**: sections edited in the admin panel (Rules text). `{budget}`, `{formations}`, `{maxPerClub}`, `{tradesPerRound}` and `{lateJoinPerRound}` are filled in from the game settings; the PIR, coach and availability tables come from `src/game/rules.ts`.
- **Contact**: visitors give a name and email; a signed-in player's come from the account. Messages land in the admin panel's Messages page. 5 messages per hour per address; a hidden honeypot field (`leaveEmpty`) drops bot posts, answered the same way and logged.
- Public data is cached for 60 seconds; saving game settings, Rounds, Turns, news, prizes or Rules text clears that cache right after the save is answered, so the app shows the change at once (at worst within a minute).
- **Images** (crests, headshots, news and prize images) load only from `media-cdn.incrowdsports.com` and `media-cdn.cortextech.io` (the app's CSP); the panel's image fields refuse other hosts (`src/shared/images.ts`).

## Turn engine

The game moves from Turn to Turn by itself, except completion, which the admin starts after checking the final stats.

1. **Lock** at the Turn's first tip-off, to the second: every team change is refused from 00:00:00 (the server compares the clock with the lock time on each request), and the ticker writes the lock a few seconds later with a lineup snapshot of every saved team.
2. **Live**: every `live_poll_minutes` (default 5) the current Turn's games that have tipped off are fetched (two small calls per game: the header, which says when it is over, and the live site's box score, `live.euroleague.net/api/Boxscore`) into insert-only snapshots. `api-live.euroleague.net` has no points or player lines until a game ends; from then on its numbers count. When the live site doesn't answer, nothing is stored and the last numbers stay. A game that reports final keeps being fetched for `live_grace_minutes` (default 30), then its final stats are written.
3. **Check results**: once every game of the Turn is final, the status switches by itself.
4. **Complete Turn** (admin, Turn control; only once every played game has its final stats from after the grace period, or from "Re-fetch final stats"): scores the Turn (player performances, team points, provisional Round ranks, season totals and global ranks) and opens substitutions for the next Turn. The Round's last Turn also completes the Round: final Round ranks, player statistics, new prices (the EuroLeague Fantasy Challenge formula: played or coach → 0.1 × round((score − 1.1 × price) / 2.5), half steps away from zero, up to ±1.0, the score including the win bonus; DNP −0.1; never below 4.0; no change for postponed or cancelled games), then the next Round's Turn 1 with trades open.

A long-running server (`npm run dev`, `npm start`) ticks every 15 seconds. A tick first makes its database-only claims (the lock, a live poll, a reminder batch, an injury run) in a short transaction under a Postgres advisory lock, so only one server claims at a time; the live poll, Check results, the emails and the injury run follow with no transaction open. Set `ENGINE_TICKER=off` to keep a second server out. Where nothing runs in the background (Vercel), a cron calls `GET /api/cron/tick` with `Authorization: Bearer <CRON_SECRET>`. Round reminders (opt-in on the account page) go out 24 hours before a Round's first lock, once per Round and user: the tick claims a batch, then sends it after its lock is released, within 20 seconds; a failed send pauses reminders for 5 minutes and that user is tried again later.
An address Brevo refuses is skipped for that Round, so it never holds up the users after it; if no email in the batch went out, they are all tried again after the pause.

## Background tasks

One ticker runs all ten tasks (every 15 seconds; on Vercel one scheduled call of `GET /api/cron/tick` a minute). Details, switches, manual jobs and the go-live checklist: `docs/background-tasks.md` (kept local, not on GitHub). Keep both lists the same.

| # | Task | When |
|---|---|---|
| T1 | Lock the Turn | At the Turn's lock time |
| T2 | Store every team's lineup | Right after the lock |
| T3 | Live scores and final stats | Every 3 minutes while the game is locked (setting; a new database starts with 5) |
| T4 | Switch to Check results | When every game of the Turn is final |
| T5 | Round reminder emails (opt-in) | From 24 hours before a Round's first lock |
| T6 | Injury report | Every 60 minutes while trades or substitutions are open (setting, can be off) |
| T7 | Clean-up of expired sessions, old email links and unverified sign-ups | Every hour |
| T8 | Players' popularity | Every hour and after each lock |
| T9 | Leagues: each team's points before the league's first Round | Every tick; writes only once that Round is the current one |
| T10 | EuroLeague news | Every 240 minutes, at any time (setting on the News page, off at first) |

## Injury report

Game players' availability (the bar in the market, lineups and stats) comes from the basketnews EuroLeague injury report (`src/injuries/`). A run fetches the page (one request, timeout, generic user agent), parses it (club rows and Pos, Player, Status, Round, Comments; the 7 statuses are ours), matches each row to a game player of that club (full name, first initial + surname, unique surname, `injury_aliases`, Sasha/Iffe-style first names), then in one transaction replaces `injury_reports` and sets every game player the scraper looks after: listed players get the report's status, everyone else Ready. A page with fewer than 15 clubs or no rows changes nothing. A status set by hand on Game players sticks (`availability_source = ADMIN`) until **Hand back** on the Injuries page. The tick runs it when the scraper is on, the game is open (trades or substitutions) and the interval has passed; **Run now** starts one as a job. The Injuries page lists the report, lets the admin match an unmatched row to a player (stored as an alias), and lists the players set by hand.

**Testing only**: the admin panel has a **Reset to Round 1** page (Testing, below Season simulation; type RESET; then keep every team, empty every team back to the full budget, or delete every team). It clears the season's results, prices and live data and puts the game back on Round 1, Turn 1, Trades open. It shows only with `ALLOW_GAME_RESET=true` (in development or on a Preview), and never in Production. A full browser dry run with 8 fake managers is described in the project skill `.claude/skills/f27-dry-run/`.

## EuroLeague news

**Get EuroLeague news** on the panel's News page adds the newest items (15) of the season's page on euroleaguebasketball.com (`src/news/`), published with their own dates. It runs on that click or, when **Run automatically** is on there, at its interval (240 minutes at first), at any time, also while games are on; both as the same job. The page shows the last run and its error. It saves the headline, the teaser, the date and the article's address, never the article text or its photos (EuroLeague's copyright), and leaves EuroCup items out. Only items that aren't here yet are added (the slug comes from the article's address), so edits and news written by hand stay. To hide an item, empty its "Publish at": a deleted one, or one whose slug was changed, comes back while it is still among the newest 15. A page that can't be read or looks different adds nothing.

## Player accounts

Pages at http://localhost:3000: `/signup` (four steps: account, about you, favourite team, review; the draft is kept in `sessionStorage` without the password), `/signup/google` (finishes a Google sign-up), `/verify`, `/login`, `/forgot-password`, `/reset-password`, `/welcome`, `/account` (profile, e-mail notifications, password, delete account), `/terms`, `/privacy`.

- A new account can't sign in until its email is verified (link valid 24 hours). The link signs in only the browser whose sign-up created the account. Opened anywhere else, it confirms the email, drops the password chosen at sign-up and asks for a password right there, so whoever signed up with someone else's address can't use it. Reset links work once, for 1 hour. One account email per address per minute: a second request inside that minute is answered the same way but sends nothing.
- Signing up with an email that already has an account sends that address an "already registered" email (with a reset link) instead, so the form never reveals which emails exist.
- Changing or resetting the password signs out the other devices and sends a "password changed" email. A reset also removes the Google link of an account that had a password. Deleting the account needs the password. A Google-only account confirms with Google first (valid 10 minutes) to set a password or, after typing `DELETE`, to delete the account; admin accounts are deleted in the admin panel instead.
- **Email**: with `BREVO_API_KEY` and `MAIL_FROM` set, emails go through Brevo. Without them, development prints each email (with its link) in the `[api ]` log; production refuses to start.
- **Google**: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (redirect URI `<BASE_URL>/api/auth/google/callback`); the Google button stays hidden until both are set. Signing up with Google, and linking an existing account on its first Google sign-in, work only for `@gmail.com` and Google Workspace addresses; any other player signs up or in with a password and uses **Link Google** on `/account` (same email only). The owner of an existing account gets an email when Google is linked.
- `BASE_URL` is the public address used in email links (default `http://localhost:3000` locally; `https://`, no trailing slash, in production).

## Admin panel

Open http://localhost:3000/admin/ and sign in as an admin. Pages: dashboard (season progress, last sync, top 5 by average PIR, latest games, locked rows, game status, next lock, score check; during a season simulation its game numbers stop at the simulated Turn, and a note says so), teams, players (profile, roster stints, game log), rosters, games (tip-off, schedule details and editable box score), player stats; game: settings (status, budget and limits), Rounds and Turns, game players (prices, availability, CSV import of initial values), news, prizes, jobs, Turn control (status, live switch, the current Turn's games with their final-stats state and PIR checks, Fetch live now, Re-fetch final stats, Mark final for a game the API never reports as played, Complete Turn), EuroLeague API (each sync part as a job, last runs), Missing prices (inline price entry; "EuroLeague team changes" lists who joined, left or changed club in each Round), Injuries (scraper switch and interval, Run now, the latest report with matching, players set by hand); player app: Messages (contact messages, with a badge for new ones; reply by email, mark handled, delete) and Rules text (the Rules page sections: edit, add, reorder, delete); and users. The season picker in the top bar filters every page.

**Leagues.** The private and public leagues that players create: search, rename, hide a public one from the public list (its teams still see it) or delete one. The page never shows a join code.

**Build jobs.** "Build Rounds and Turns" groups the season's games into Rounds (one per gameday) and Turns (one per Europe/Madrid game day; each Turn locks at its day's first tip-off). "Build game players" makes one game player per active roster stint (position 1/2/3 → G/F/C, head coaches → HC). Both run in the background (`jobs` table, polled every 2 s on the page). Only one job of each type runs at a time, and a job with no result after 10 minutes is marked failed. Locked Rounds, Turns, moved games and game players are kept as they are. So are Turns that have started (live or completed, and the current Turn from its lock time) with their games: a schedule change never re-times, renumbers or empties them. A game now due on such a Turn's day stays where it is and is counted as `gamesToAssign`, to be moved by hand. A day whose games all sit in other Turns gets no Turn, since an empty one can't be completed. If the current Turn is still open and its games move to another day, or a new day comes before it, the Round's first open Turn becomes the current one (the job says so; it locks at once if its lock time has passed).

**Edits stick.** Saving a row in the panel locks it (`locked = true`): the sync still adds new rows but never overwrites a locked one. **Unlock** hands the row back to the sync, which restores the API's values on its next run. Teams, players, rosters, games and stat lines can't be added by hand: they come from the EuroLeague API only (**Fetch from EuroLeague** on each Raw page, or `npm run sync`).

Only active admins can sign in to the panel; players sign in to the player app with the same `users` table.

## Tables

Raw EuroLeague data (filled by the sync):

| Table | Key | Notes |
|---|---|---|
| `elg_teams` | `code` | Club fields; `country` → `country_code/name`, `images.crest` → `crest_url` |
| `elg_players` | `code` (person code) | Players and head coaches; height/weight 0 → null |
| `elg_season_rosters` | `external_id` | `season_code`, `team_code`, `player_code`, `type` (`J`/`E`), `dorsal`, `position`, dates, `headshot_url` |
| `elg_games` | `game_code` (e.g. `E2026_7`) | Unique `(season_code, game)`; `stats_synced_at` marks stored stats; `tip_off_at`, scores, `overtimes`, `home_ot_points`/`away_ot_points`, `game_status` from the v2 games list |
| `elg_player_game_stats` | `(game_code, player_code)` | All API stat fields; `is_home`; players who did not play are kept (`time_played = 0`) |

Game tables (edited in the panel or built by the jobs):

| Table | Key | Notes |
|---|---|---|
| `game_settings` | `competition` (unique) | Status (trades open / live games / check results / substitutions open), current Round and Turn, budget, limits, sponsor, injury scraper (switch, interval, last run, last error, source update time), live switch, poll and grace minutes |
| `rounds` | `id`; unique `(competition, season_code, number)` | One per gameday; phase, status |
| `turns` | `id`; unique `(round_id, number)` | One per game day; `lock_at` = first tip-off |
| `turn_games` | `game_code` | The Turn a game belongs to; `locked` when the admin moved it; outcome (played / postponed / cancelled), `final_at`, `stats_final_at` |
| `players` | `id`; unique `(competition, season_code, player_code)` | Game players: team, position (G/F/C/HC), `initial_value` and `price` (credits, one decimal), availability status and `availability_source` (`SCRAPER` or `ADMIN`) |
| `injury_reports` | `id` | The latest injury report (replaced by each good run): club, player as listed, status, Round text, comments (shown in the injury badge's tooltip), matched game player |
| `injury_aliases` | `id`; unique `(competition, team_code, name_key)` | Report names matched by hand to a game player |
| `jobs` | `id` | Background jobs (builds, Turn completion, live fetch, sync parts, reset): type, status, progress, result or error; one RUNNING job per type (partial unique index) |
| `news`, `prizes` | `id` | Site content (news slug is unique; prizes per season and rank range) |
| `userteams` | `id`; unique `(user_id, competition, season_code, team_number)` and `(competition, season_code, name_key)` | Players' Classic teams: name, favourite team, budget, bank (never below 0), formation, captain, joined Round, version, season score, global rank |
| `leagues`, `league_members` | `id`; `id` | Private and public leagues of the players (name, type, owner, first Round, maximum size, hidden or deleted) and their teams, with each team's points before the league's first Round |
| `userteam_slots` | `(userteam_id, slot)` | 11 slots (1–4 G, 5–8 F, 9–10 C, 11 coach): role (starter, 6th man, bench, coach), player (prices come from `players`) |
| `userteam_rounds` | `(userteam_id, round_id)` | The team at the start of each Round, the trades used in it, Round score, rank and whether it is final |
| `userteam_turns` | `(userteam_id, turn_id)` | Lineup snapshot at the Turn's lock (what other players see) and the Turn score |
| `players_performance` | `(game_code, player_id)` | Each game player's game: PIR categories, PIR, win, base score, DNP, outcome (written at Turn completion) |
| `players_statistics` | `(player_id, round_id)` | Per Round: games, score, last 3/5/10 averages, season totals, price before and after |
| `elg_live_games`, `elg_live_stats` | `id` | Insert-only live snapshots of the current Turn's games (header and stat lines) |
| `round_reminders_log` | `(round_id, user_id)` | One Round reminder per user and Round |

Player app content:

| Table | Key | Notes |
|---|---|---|
| `contact_messages` | `id` | Contact form messages: sender (`user_id` when signed in), name, email, topic, message, status `NEW`/`HANDLED`, who handled it and when |
| `content_sections` | `id`; unique `(page, anchor)` | Editable page text (only `rules` so far): heading, plain-text body with `{tokens}`, sort order, last editor |

Accounts:

| Table | Key | Notes |
|---|---|---|
| `users` | `id`; unique `email` | `role` `ADMIN` or `USER` (players, who cannot sign in to the panel), `status`, argon2id `password_hash` (null for Google-only accounts), sign-up fields, `email_verified_at` |
| `refresh_tokens` | `id` | SHA-256 of each refresh token; rotated on use, revoked on sign-out or password change |
| `email_tokens` | `id`; unique `token_hash` | Single-use verify and reset links (SHA-256 only); one live token per user and purpose |
| `oauth_accounts` | `id`; unique `(provider, provider_user_id)` | Google sign-ins linked to a user |

Every data table also has `locked` (see Admin panel).

Column names mirror the API in snake_case, except: `group` → `group_name` (SQL reserved word), `startime`/`endtime` → `start_time`/`end_time`, and nested objects flattened as noted above. Schedule dates are stored as `DATE`; times are kept as the API's `HH:MM` text (the API gives no timezone). Roster timestamps carry no timezone either and are stored with the API's wall-clock value.

## Scripts

| Script | What it does |
|---|---|
| `npm run sync` | Run the sync |
| `npm run sim` | Season simulation (local database only): resets the game to Round 1 with every team emptied, then plays every Turn up to where the real game stands with 10 simulated users and every account that can sign in, 2 teams each, and checks scores and prices (`-- --seed N`, `-- --no-sync`, `-- --manual "Team name"` for a team you play yourself, `-- --pauses` to stop at every game mode and `-- --continue` to move to the next one, `-- --restart` to start over a paused run, `-- --restore-times` to end one). See `.claude/skills/f27-season-sim/` |
| `npm run dev` | Player app (Nuxt, :3000) and Express API + admin panel (:3001) with auto-reload |
| `npm run dev:api` / `npm run dev:app` | Only Express / only Nuxt |
| `npm run build` / `npm start` | Build the admin SPA (`dist/web`), server (`dist`) and player app (`.output`), then run both servers |
| `npm run typecheck` | `tsc`, then `vue-tsc` for the admin SPA and the Nuxt app and server |
| `npm run lint` | ESLint |
| `npm test` | Vitest: sync and API tests (`tests/`, fixtures are trimmed real API responses), admin SPA tests (`web/tests/`) and player app tests (`app/tests/`) |
| `npm run test:db` | The engine's SQL functions against a local `*_test` database (`TEST_DATABASE_URL`) |
| `npm run test:e2e` | Playwright end-to-end tests (`e2e/`, Chromium, desktop and phone) against the **built** servers on ports 3100/3101 and a local `*_e2e` database (`E2E_DATABASE_URL`), rebuilt from a copy of the dev database before every run (`e2e/db-setup.ts`; the dev database is only read; the copy keeps no sessions, email links, contact messages or password hashes). Run `npm run build` first. Includes axe (WCAG 2.2 AA) and keyboard checks |
| `npm run test:e2e:prod` | The same in production mode (`NODE_ENV=production`, https `BASE_URL`, placeholder Brevo key): CSP nonces, helmet headers, Secure cookies; the sign-up spec (which would email) is left out |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:seed` | Create or reset the admin login |
| `npm run db:generate` | Regenerate the Prisma client |
