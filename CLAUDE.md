# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Fantasy27: a EuroLeague data sync, an admin panel and a player app (accounts so far) on the same PostgreSQL database (`fantasy27`).

- **Sync** (`npm run sync`, `src/sync.ts`, `src/sync/`, `src/euroleague/`): pulls teams, players and head coaches, season rosters, games (plus tip-off, scores and overtimes from the v2 games list) and per-game player stats from the unofficial `https://api-live.euroleague.net` API and upserts them into the `elg_*` tables. Details in `README.md`.
- **Game setup** (`src/game/`, `src/jobs/`): game settings, Rounds and Turns, game players (prices, availability, CSV import), news and prizes, edited in the panel; two background build jobs (Rounds and Turns, game players).
- **Admin panel**: a Vue 3 SPA (`web/`) on an Express 5 + TypeScript JSON API (`src/`, `/api/*`), built from Chris's admin-panel boilerplate (auth, CSRF, rate limits, users). Admins view and edit every table.
- **Player app**: Nuxt 4 (`app/`, `server/`, `nuxt.config.ts`) on port 3000, in front of Express (port 3001), to which it proxies `/api/*` and `/admin/*`. Shell (Phase 4): `app` layout with status strip and navigation; home (countdown, Leaders by base score from `src/game/scoring.ts`, Round games, news), news, rules (sections edited in the panel), prizes, contact (messages to the panel's Messages page), "Coming soon" placeholders for later pages; public data from `src/public/game-routes.ts` (cached 60 s, cleared by panel writes); images only from the hosts in `src/shared/images.ts` (also the CSP `img-src`). Player accounts: sign-up (email or Google), email verification, sign-in, password reset, account page (`src/auth/account-flows.ts`, `src/auth/google.ts`, `src/account/`, `src/public/`). Emails go through Brevo, or to the server log in development without `BREVO_API_KEY`.
- **Edits stick**: every data table has a `locked` column. Saving a row in the panel (PATCH, or creating it) sets `locked = true`; the sync still creates missing rows but gives locked rows `update: {}`. "Unlock" (`POST /api/<entity>/<key>/unlock`) hands the row back to the sync.

Stack exceptions to the global defaults: none (the admin panel stays a Vue 3 + Vite SPA served by Express under `/admin/` because it needs no SSR/SEO; the player app is Nuxt).

## Commands

- `npm run dev` (`scripts/run-both.mjs`): Nuxt at http://localhost:3000 (open this; admin panel at `/admin/`) and Express with auto-reload (tsx watch) at :3001 (`PORT`), with the admin Vite in middleware mode inside Express (`web/vite.config.ts`; HMR on 24679). Same origin for everything, so cookies and CSRF behave as in production. `dev:api` / `dev:app` start one server. The preview config (`.claude/launch.json`) uses `dev --no-watch`. In development every account email (with its link) is printed in the `[api ]` log.
- `npm run build` (`vite build --config web/vite.config.ts` → `dist/web`, `tsc -p tsconfig.build.json` → `dist/`, `nuxt build` → `.output`), then `npm start` (both built servers).
- `npm run sync [-- --season E2025]`: the sync.
- `npm run typecheck` (`tsc` for server, sync and node tests, `vue-tsc` with `web/tsconfig.json`, then `nuxt prepare` and `vue-tsc` for the Nuxt app, server and node tsconfigs in `.nuxt/`), `npm run lint` (ESLint with typescript-eslint and eslint-plugin-vue), `npm test` (Vitest projects: `node` = `tests/`, `web` = `web/tests/` and `app` = `app/tests/`, both in jsdom).
- Tests never touch the database or the network: `tests/` covers the sync (fake db/API in `tests/fakes.ts`, including locked rows), schemas, HTTP client, config, token helpers, `src/lib/http.ts`, security headers/CSRF/rate limits and routing/auth guard via `createApp()` with `stubFrontend` from `tests/helpers.ts`, route logic (refresh rotation, users guards, lock/unlock, stat-line rules, link and id checks) in `tests/routes.test.ts` with `vi.mock('../src/db.js')` and a fake client, and the seed password rule; `tests/accounts.test.ts` covers the account flows, Google and public routes the same way; `web/tests/` covers pages, `useList`, `StatLineDialog` and the API client with Testing Library + MSW (`web/tests/setup.ts`, `renderApp()` in `web/tests/helpers.ts`); `tests/player-app.test.ts` covers the public game, contact and content routes, `tests/scoring.test.ts` the base score; `app/tests/` covers the Nuxt API client, helpers, `PasswordInput`, the sign-up wizard, the account forms, the verify page states, the shell (status strip, nav, drawer), the home hero, the shared composables and the contact form; `tests/availability-bar.test.ts` keeps the bar widths equal to `AVAILABILITY_VALUE` (plain components with explicit imports; `NuxtLink` stubbed in `app/tests/setup.ts`). DB-backed integration tests would need a separate test database (not set up).
- `npm run db:generate` (also on `postinstall`), `npm run db:migrate` (`prisma migrate dev`), `npm run db:seed` (upserts the admin login only; never deletes data). Ask Chris before any migrate/db command.
- Node 22 (`.nvmrc`, `engines`).

## Database

- Local PostgreSQL. Chris maintains `.env` (never read it; `.env.example` holds the names). Runtime (panel and sync) uses `DATABASE_URL_POOLED || DATABASE_URL` (`src/db.ts`, shared `prisma` client with the PrismaPg adapter); migrations and the seed use `DIRECT_URL || DATABASE_URL` (`prisma.config.ts`).
- Prisma 7: `prisma/schema.prisma`, migrations in `prisma/migrations/` (listed below). The `prisma-client` generator writes to `src/generated/prisma` (gitignored, ESM, `.js` import extensions); import from `./generated/prisma/client.js`.
- Direct connections open with `TimeZone=UTC` (`src/lib/db-config.ts`): the pg adapter sends dates without an offset, and the local server runs in Europe/Bucharest, so without it every `timestamptz` is stored shifted (Prisma reads it back "correctly", which hides the bug). Check stored instants with SQL, not only through Prisma.
- Raw tables (snake_case columns; Prisma models `Elg*`, e.g. `prisma.elgGame`): `elg_teams` (key `code`), `elg_players` (`code`, players and head coaches), `elg_season_rosters` (`external_id`; rows created in the panel get negative ids), `elg_games` (`game_code` like `E2026_7`, unique `(season_code, game)`, `stats_synced_at`, `tip_off_at`, scores, `overtimes`), `elg_player_game_stats` (`(game_code, player_code)`, cascades when its game is deleted).
- Game tables: `game_settings`, `rounds`, `turns`, `turn_games`, `players` (game players, model `Player`; not the raw `elg_players`), `jobs`, `news`, `prizes`. Player app content: `contact_messages`, `content_sections` (unique `(page, anchor)`; bodies are plain text with `{tokens}`). Money is `Decimal(4,1)` (credits); convert with `num()`. Availability bar values are derived in code, never stored or shown as numbers.
- `users` (role `ADMIN`/`USER`; only active admins sign in to the panel, active and verified users to the player app; sign-up columns, `email_verified_at`, nullable `password_hash` for Google-only accounts), `refresh_tokens`, `email_tokens` (verify/reset links, SHA-256 only, single-use), `oauth_accounts` (Google links).
- Migrations: `init` (sync tables), `admin_panel` (users, refresh tokens, `locked` columns), then `elg_rename` (hand-written renames), `elg_game_results`, `game_foundation` (stops if any user still has role STAFF), `accounts` (sign-up columns, email tokens, OAuth accounts), `player_app_shell` (contact messages, content sections, seeds the 11 Rules sections). The `jobs` partial unique index needs the `partialIndexes` preview feature.
- `prisma/seed.ts`: upserts `admin@example.com` (argon2id via `@node-rs/argon2`) and nothing else; refuses `NODE_ENV=production`. Password from `prisma/seed-password.ts`: `SEED_ADMIN_PASSWORD` (12+ chars) if set, else `admin123` only for a localhost database; any other host without it throws. The demo button (`GET /api/auth/demo`) always shows `admin123`, so it only works where the seed used that.

## Rules and gotchas

Read `docs/architecture.md` before changing routes, auth, security middleware or the front end (layout, auth details, UI conventions).

- Every data route has `requireAuth` and `requireAdmin`; `/api/account` has `requireAuth` only and keys every query by `req.user.id`; `/api/public` (including `POST /contact`, 5 per hour) and the sign-up/verify/reset/Google routes are public and rate-limited, and never reveal whether an email has an account. Only Zod-parsed fields reach Prisma; sign-up and account schemas are shared with Nuxt from `src/shared/` (`@shared`). New routes throw typed errors (`src/lib/errors.ts`) and parse with `parseOrThrow`.
- Panel edits lock rows; the sync and the build jobs leave locked rows alone (the CSV import of initial values does not lock).
- Zod 4: `.partial()` keeps `.default()`s, so PATCH schemas come from a defaults-free base.
- Front ends: every API call goes through `web/src/api/client.ts` (admin) or `app/composables/useApi.ts` (player app): CSRF header, one shared token refresh. Never use `v-html`.
- Player app: fetch data in the browser only (`onMounted`), never during SSR (server-side fetches share one rate-limit bucket from 127.0.0.1). Express decides security headers for `/api` and `/admin`; Nuxt's nuxt-security CSP uses nonces, so no inline styles or scripts in production. Don't replace `server/middleware/express-proxy.ts` with a `routeRules` proxy: that would pass the client's `X-Forwarded-For` through, which Express trusts from loopback.
- CSP allows no inline scripts; bind dynamic styles with object syntax (`:style="{ width }"`). Tests need a 43-char CSRF token.

## Deploy (not set up)

- Not deployed. Before a Vercel deploy: decide where the sync runs (a scheduled job or Chris's PC), Redis or `RATE_LIMIT_STORE=memory`, how Nuxt and Express are hosted together (today Nuxt proxies to Express on the same machine), `BASE_URL`, `BREVO_API_KEY`/`MAIL_FROM` (production refuses to start without them) and the Google redirect URI, and check that the CDN serves `dist/web` (`vercel.json` repeats helmet's headers for non-API paths; a test keeps its CSP equal to helmet's). Follow the `vercel-deploy` skill. `vercel-build` runs `prisma migrate deploy` only when `VERCEL_ENV=production`.

## Previews

Screenshots of the running admin panel (seeded admin, synced data) live in `previews/`; the real player app pages in `previews/app/` (made with a throwaway `preview-user@example.com` account, deleted afterwards; `signup-google` is missing until Google is configured); player app mockup screenshots are in `design/mockups/previews/`: `<page>-desktop.png` (1440×900) and `<page>-phone.png` (390×844). Regenerate after visual changes (Playwright MCP; delete the `.playwright-mcp/` folder it leaves).
