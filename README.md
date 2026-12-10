# Fantasy27

Syncs EuroLeague data from the unofficial `https://api-live.euroleague.net` API into a local PostgreSQL database (`fantasy27`): teams, players and head coaches, season rosters, games (with tip-off times, scores and overtimes) and per-game player stats, into `elg_*` tables. An admin panel shows and edits all of it and runs the fantasy game's setup: game settings, Rounds and Turns, game players with prices and availability, news and prizes.

Stack: TypeScript (strict), Node 22, Prisma 7 (PostgreSQL driver adapter), Zod, fast-xml-parser; admin panel: Express 5 API + Vue 3 / Vite / Pinia / vue-router / Tailwind 4; Vitest (+ Testing Library and MSW), ESLint.

## Setup

1. `npm install` (also runs `prisma generate`).
2. Copy `.env.example` to `.env`: set `DATABASE_URL` to your local Postgres, database `fantasy27`; for the admin panel also `JWT_SECRET` (≥ 32 characters) and, locally, `DEMO_LOGIN=true`.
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
4. **Game results**: `GET /v2/competitions/E/seasons/{season}/games` → fill `tip_off_at` (UTC), `local_time_zone`, `home_score`/`away_score` (null until played), `overtimes` and `game_status` on existing, unlocked games. A failure here is listed with the other problems and does not stop the stats step.
5. **Stats**: for games with `played = true` and `stats_synced_at IS NULL` only, `GET /v3/competitions/E/seasons/{season}/games/{game}/stats` → upsert `elg_players` and `elg_player_game_stats`, then set `stats_synced_at`. A game with no stats yet (HTTP 204 or 404) is retried on the next run.

One failing club, game or malformed schedule row never stops the others: it is logged, listed at the end, retried on the next run, and the command exits with code 1.

The sync is repeatable: every write is an upsert, and stats are fetched once per game. Requests go one at a time with `REQUEST_DELAY_MS` (default 1000) between them; 429, 5xx and network errors are retried up to 3 times with backoff (honouring `Retry-After`). Every API response is validated with Zod; an unexpected shape is reported with the field path (for the clubs list or the schedule it stops the run, since nothing else can sync without them).

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | PostgreSQL connection string |
| `SEASON_CODE` | `E2026` | Season to sync; `--season` overrides it |
| `REQUEST_DELAY_MS` | `1000` | Pause between API requests |

The panel also reads `REDIS_URL` (optional): rate limits and the game settings cache use it when set. Without it they stay in memory in development, and the cache is off in production.

## Admin panel

```powershell
npm run dev
```

Open http://localhost:3000 and sign in as an admin. Pages: dashboard (season progress, last sync, top 5 by average PIR, latest games, locked rows, game status, next lock, score check), teams, players (profile, roster stints, game log), rosters, games (tip-off, schedule details and editable box score), player stats; game: settings (status, budget and limits), Rounds and Turns, game players (prices, availability, CSV import of initial values), news, prizes, jobs; and users. The season picker in the top bar filters every page.

**Build jobs.** "Build Rounds and Turns" groups the season's games into Rounds (one per gameday) and Turns (one per Europe/Madrid game day; each Turn locks at its day's first tip-off). "Build game players" makes one game player per active roster stint (position 1/2/3 → G/F/C, head coaches → HC). Both run in the background (`jobs` table, polled every 2 s on the page). Only one job of each type runs at a time, and a job with no result after 10 minutes is marked failed. Locked Rounds, Turns, moved games and game players are kept as they are.

**Edits stick.** Saving a row in the panel locks it (`locked = true`): the sync still adds new rows but never overwrites a locked one. **Unlock** hands the row back to the sync, which restores the API's values on its next run. Rows created in the panel are locked from the start.

Only active admins can sign in. `npm run build` then `npm start` runs the compiled panel.

## Tables

Raw EuroLeague data (filled by the sync):

| Table | Key | Notes |
|---|---|---|
| `elg_teams` | `code` | Club fields; `country` → `country_code/name`, `images.crest` → `crest_url` |
| `elg_players` | `code` (person code) | Players and head coaches; height/weight 0 → null |
| `elg_season_rosters` | `external_id` | `season_code`, `team_code`, `player_code`, `type` (`J`/`E`), `dorsal`, `position`, dates, `headshot_url` |
| `elg_games` | `game_code` (e.g. `E2026_7`) | Unique `(season_code, game)`; `stats_synced_at` marks stored stats; `tip_off_at`, scores, `overtimes`, `game_status` from the v2 games list |
| `elg_player_game_stats` | `(game_code, player_code)` | All API stat fields; `is_home`; players who did not play are kept (`time_played = 0`) |

Game tables (edited in the panel or built by the jobs):

| Table | Key | Notes |
|---|---|---|
| `game_settings` | `competition` (unique) | Status (trades open / game locked / substitutions open), current Round and Turn, budget, limits, sponsor, injury scraper |
| `rounds` | `id`; unique `(competition, season_code, number)` | One per gameday; phase, status |
| `turns` | `id`; unique `(round_id, number)` | One per game day; `lock_at` = first tip-off |
| `turn_games` | `game_code` | The Turn a game belongs to; `locked` when the admin moved it |
| `players` | `id`; unique `(competition, season_code, player_code)` | Game players: team, position (G/F/C/HC), `initial_value` and `price` (credits, one decimal), availability status |
| `jobs` | `id` | Background jobs: type, status, progress, result or error; one RUNNING job per type (partial unique index) |
| `news`, `prizes` | `id` | Site content (news slug is unique; prizes per season and rank range) |

Every data table also has `locked` (see Admin panel). `users` and `refresh_tokens` belong to the admin panel; `users.role` is `ADMIN` or `USER` (game users, who cannot sign in to the panel).

Column names mirror the API in snake_case, except: `group` → `group_name` (SQL reserved word), `startime`/`endtime` → `start_time`/`end_time`, and nested objects flattened as noted above. Schedule dates are stored as `DATE`; times are kept as the API's `HH:MM` text (the API gives no timezone). Roster timestamps carry no timezone either and are stored with the API's wall-clock value.

## Scripts

| Script | What it does |
|---|---|
| `npm run sync` | Run the sync |
| `npm run dev` | Admin panel with auto-reload (API + Vite) |
| `npm run build` / `npm start` | Build the panel (`dist/web`) and server (`dist`), then run it |
| `npm run typecheck` | `tsc` and `vue-tsc` |
| `npm run lint` | ESLint |
| `npm test` | Vitest: sync and API tests (`tests/`, fixtures are trimmed real API responses) and Vue tests (`web/tests/`) |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:seed` | Create or reset the admin login |
| `npm run db:generate` | Regenerate the Prisma client |
