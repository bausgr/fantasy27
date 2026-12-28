# Fantasy27 front end: dark mockups (plan and outcome)

Approved plan from 2026-12-08, updated with what was built. Status: **Courtside chosen; Phase 1 of the Classic-mode plan built (2026-12-09), waiting for Chris's approval.** The overall plan is `docs/plans/Project_plan_by_claude_upd_09.12.26.md` (kept local).

## Team overview, approved by Chris 2026-12-24 and built

The page between Home and the roster (court + market). `team-overview.html` + `pages-overview.js`; every team link opens it and "Manage team" opens `team.html`.

- **Card:** team name with a pencil, rank and FPT of the latest Round with points ("so far" while the Round runs), FPT total, Round | Turn | status | countdown, "Manage team" ("View team" in Live games and Check results).
- **Main leagues:** Global, country, favourite club: rank "over" number of teams; each opens `rankings.html` (`?country=GR`, `?club=PAN`). Trophy Cup and Personal leagues: coming later.
- **Pencil dialog:** change the name (trades or substitutions open), delete the team (trades open only, after typing the name). While locked it opens with the reason and disabled buttons.
- States: `?status=trades|locked|check|subs`, `?new=1` (never saved), `?nocountry=1`.
- Previews: `previews/a-team-overview{,-live,-check,-subs,-new,-nocountry,-edit,-delete,-edit-locked}-{desktop,phone}.png`, `a-rankings-{country,club}-{desktop,phone}.png`.

## Phase 6: Turn/Round engine mockups (2026-12-12), waiting for Chris's approval

The player-app side of Phase 6 (plan section "Phase 6 detail"). Mock data only.

- **Four statuses** via `?status=trades|locked|check|subs`. `check` = "Check live scores": all of the Turn's games are over and the final stats are being checked; the team stays read-only.
- **Status strip:** the countdown shows only in `trades`/`subs`. `locked`: a red dot that pulses (grows and brightens, shrinks and fades; static under reduced motion) with "LIVE · n games on". `check`: a steady amber dot, "All games over".
- **Court token** (`team.html`): position letter and surname, price in cr, the Turn he plays (T1/T2) and the next opponent with a house (home) or plane (away) icon, a × sell button on a white circle, a round swap button on the photo, a thin coloured line under the name (green when Ready) (the status is in the tooltip and for screen readers; no bar or text, to save space), and a hot badge (red fire on gold) when his Round score beat his own price in each of his last 3 Rounds. The mock also marks the captain hot so every screenshot has one. Same details (and the thin line) in the 6th man and bench rows; the market keeps the full availability bar and gets the hot badge. In `locked`/`check` the court shows each player's points; players whose game is in a later Turn show no points.
- **Team page:** the Substitutions card is gone; a Global rank card; live and check banners.
- **Rankings** (`rankings.html`, nav "Rankings"): Global League, Season | Round tabs, a Round picker (the current Round is "provisional" after a completed Turn), search, my team pinned, 50 rows per page, rank medals for 1–3, team name with the manager's full name below, rank movement, a forced tie at 6/7 with the tie-break note. A notice in `locked`/`check`: ranks change only when the Turn is completed.
- **Team view** (`team-view.html?team=`): another team read-only, as at the latest lock; players of a later Turn show "–".
- **Home:** a `check` hero; the Classic card shows "Round n so far", season total and global rank.
- **Create team** outside `trades`: the nav link and the home card open a "Team creation is closed" dialog.
- **My account:** a new "Email me before each Round's deadline" switch (off), next to "Prize news and offers".
- Files: `pages6.js` (rankings and team view), `rankings.html`, `team-view.html`; edits in `app.js`, `pages.js`, `theme.css`, `shared/f27.js`.
- Previews: `previews/a-{team,team-live,team-check,team-subs,home-live,home-check,rankings,rankings-round,team-view,create-closed,account}-{desktop,phone}.png`. Checked: no page errors, no horizontal scroll at 1440 and 390.

## Phase 3: account mockups (2026-12-10), approved by Chris 2026-12-10

The account pages for Phase 3 (plan section "Phase 3 detail"). Mock data only; nothing is sent anywhere.

- **Sign-in** (`login.html`): "Continue with Google" under the form, "Forgot password?" opens `forgot.html`. States via `?state=`: `unverified` (verify first, "Send it again"), `google-error`, `deleted`.
- **Sign-up** (`signup.html`): Google button above the form. The done screen says the link works for 24 hours and points to sign-in (nobody signs in before verifying). `?mode=google`: names and email prefilled from Google (email read-only), no password fields, "Create account" on the review step opens `welcome.html`.
- **Forgot password** (`forgot.html`): email form, then a "check your email" screen that never says whether the account exists (link valid once, 1 hour).
- **Reset password** (`reset.html`): new password with the rule checklist, then `welcome.html?from=reset`. `?state=expired`: "This link no longer works" with "Send a new link".
- **Verify email** (`verify.html`): "Verifying…" then "Email verified" (signed in, Continue). `?state=verifying|done|expired`; expired offers a new link by email with a neutral answer.
- **Welcome** (`welcome.html`): placeholder home until Phase 4, with a minimal header (logo, Account, Sign out).
- **My account** (`account.html`): profile (email locked, "contact us" to change it), e-mail notifications switch (saved on change), change password (or set one for Google-only accounts), Google sign-in linked or not (unlink disabled without a password), delete account in a dialog (password, or typing DELETE for Google-only). Variants: `?account=linked`, `?account=google`, `?dialog=delete`.
- Shared helpers in `pages.js` (`CxAuth`: password checklist, show/hide, validation, Google button); styles for the Google button, the "or" divider, read-only fields and the danger button in `theme.css`. The sidebar user name now links to `account.html`.
- Previews: `previews/a-{login,login-unverified,signup,signup-google,forgot,reset,reset-expired,verify,verify-done,verify-expired,welcome,account,account-google,account-delete}-{desktop,phone}.png`. Checked: no console errors, no horizontal scroll at 1440 and 390, validation focus, unlink disabled for Google-only accounts.

## Phase 1: Classic-mode mockups (2026-12-09)

Courtside now shows every player-app screen with the real rules (see the root plan). Built:

- **Shared rules** (`shared/f27.js`, rewritten): 100 cr (late join 100 + 0.3 × Rounds played, so 104.5 in Round 16); 10 fixed slots (4 G, 4 F, 2 C) + head coach; formations 2-2-1, 1-2-2, 2-1-2, 1-3-1, 3-1-1 pick the starting five, the 6th man is any position, 4 bench. Selling empties the slot in place. Max 4 per club (coach excluded). Trades = sells this Round (coach counts), Reset ↺ restores last Round's roster and gives them back. Substitutions: 4 per Round (or unlimited), one court↔bench swap = 1, counted only while substitutions are open. Scoring: PIR → +10% of |score| on a win → captain ×2 / bench ×0.5, rounded half away from zero; coach bands ±10/20/25 and −5/10/20. Availability statuses with derived bar values (no % shown). Turns = game days (up to 3). Standings computed from played games.
- **Game status** from `?status=trades|locked|subs` (default trades) and `?subs=unlimited`; links keep it. A fixed mock clock per status (then ticking): trades = 28 h before Turn 1's first tip-off, locked = 65 min after it (live view replays Round 15 numbers), subs = 7.5 h before Turn 2.
- **Shell** (`app.js`): sidebar with the spec's nav (Home, Stats, Lineups, News, Schedule, Standings, Rules, Prizes, Contact us), Classic teams and a Draft placeholder, user and sign out; status strip `R16 | T1/2 | TRADES OPEN | countdown` (LIVE while locked); competition select; sponsor placeholder. Below `lg`: bottom nav (Home, My team, Lineups, Stats, More → menu dialog).
- **Pages:** `index.html` (countdown to the day's lock or "Games on", Classic team card with live score, + Create team 1 of 2, Draft dummy, Leaders of the night / last Round, Round games by Turn, news, sponsor slot); `team.html` (status cards, court with left toolbar CAP / formation / Reset ↺ + confirm, swaps, 6th man, bench, coach, live score table, market filtered by position, Turn, team, availability, max price, sorted by PIR, price, availability, team, picks; Save with "Unsaved changes"; Random team); `lineups.html`; `standings.html` (columns from euroleague.net: GP, W, L, Win%, PTS+, PTS−, +/−, H, A, OT, L10, plus streak; playoff and play-in zones); `news.html`; `rules.html`; `prizes.html`; `contact.html`; `signup.html` (stepper, password rules, opt-in switch, terms, review with Edit, "check your email"); `create-team.html`. `stats.html` gained an availability column and filter; `schedule.html` shows up to 3 Turns; `login.html`'s "Create account" goes to the sign-up.
- Extra pages live in `a-courtside/pages.js`, which registers `window.CxPages`; `app.js` passes them shared helpers.
- B and C now load `shared/f27-v1.js` (the old placeholder rules), so they still work.

Known mockup limits: no drag and drop yet (Swap buttons stand in; drag and drop comes in Phase 5); OT record is "-" until the sync stores overtime; standings ties use point difference, not head-to-head; prices, availability, picks and ranks are mock values.

## Context

Fantasy27 will become a fantasy game for EuroLeague: users build fantasy teams from real players. The database (`fantasy27`) already holds teams, players, rosters, schedule and per-game stats (synced by `npm run sync`). Before the game rules and tech stack are decided, Chris wanted **three distinct dark-themed design directions**, all using the EuroLeague orange and inspired by the official EuroLeague Fantasy Challenge site. Leagues are out of scope for now.

Screens per mockup:

1. **Home / dashboard**: countdown to the next round's deadline, my team's points and rank (dummy), last round's top performers (real PIR), upcoming games.
2. **Team builder**: player market (filters: position, team, price, search; sort), budget, squad on a half-court (starters, 6th man, bench, head coach), captain, trades.
3. **Schedule + player card**: rounds with fixtures (date, time, scores for played games), round switcher; a player card dialog (headshot, team, position, price, average PIR, last-5 games, next 5 opponents).

## Directions (same data, different layout, type and feel)

- **A: Courtside** (`a-courtside/`, **chosen**): TV broadcast look. Warm hardwood at night, Barlow Condensed + Barlow, angled lower-third name tags, big italic numerals, the court as the hero.
- **B: Night Session** (`b-night/`): closest to the official app. Indigo night, orange gradient band, Bricolage Grotesque + Manrope, sidebar, card-based market.
- **C: Stat Desk** (`c-statdesk/`): data-dense analyst tool. Graphite, IBM Plex Sans Condensed + IBM Plex Mono, sortable tables, last-5 sparklines, PIR per credit, fixture difficulty grid.

All three: WCAG 2.2 AA contrast on dark (dark text on orange fills), visible focus, labels, `aria-label` on icon buttons, responsive (1440 desktop, 390 phone).

## Additions after the choice (Courtside only)

Chris asked to keep the Stat Desk content for users and to add a login page:

- `a-courtside/stats.html`: sortable, filterable player table (next opponent with difficulty, price, average PIR, last-5 trend, PIR per credit, points, rebounds, assists, minutes, games, picked %, add/remove), a by-round view (last 5 rounds), and "best value under 10 credits".
- `a-courtside/schedule.html#difficulty`: Difficulty tab with the 3 easiest runs, a next-6-rounds difficulty grid, and round matchups by team strength (average PIR of a team's best 8 players).
- `a-courtside/login.html`: sign in and create account tabs, show/hide password, remember me, forgot password, inline validation. Nothing is sent anywhere.
- Navigation: Home, My team, Schedule, Stats, plus sign out (links to login).

## Steps (as done)

1. **Reference capture (read-only)**: Chris's Chrome (Claude in Chrome) on the official site: home, team card, lineup, schedule, stats, player card. It is a Flutter app, so colours came from screenshots. Notes were kept in the session scratchpad.
2. **Design system per direction**: `frontend-design` and `ui-ux-pro-max` skills, tokens in each direction's `theme.css`.
3. **Data snapshot**: `design/scripts/export-mockup-data.ts` reads the current season (findMany only) and writes `data/snapshot.js` (`window.F27 = {...}`), so pages work from `file://`.
4. **Pages**: static HTML + Tailwind 4 browser build (pinned 4.3.5, jsDelivr) and Google Fonts, mockups only. Shared logic in `shared/f27.js`; each direction's `app.js` renders its pages. Images are DB crest/headshot URLs with an initials fallback.
5. **Screenshots**: Playwright at 1440×900 and 390×844 into `previews/`, reviewed and fixed. Playwright blocks `file://`, so pages were served by a throwaway Node static server on 127.0.0.1:4317.
6. **Present**: `index.html` links every page with thumbnails. Not published online, because it copies EuroLeague's look and images.

## Placeholder rules (first version, now used by B and C only)

- Fantasy points = PIR.
- Squad: 5 starters + 6th man + 3 bench + head coach; budget 115 credits; 4 trades per round.
- Captain x2, 6th man x1, bench and coach x0.5.
- Mock values: price (from average PIR plus a fixed per-player spread of ±1.5), picked %, gain, season total, rank.
- Squad changes are kept in the browser's localStorage only.

## Files

- `index.html`: overview of all directions.
- `a-courtside/{index,team,schedule,stats,login,signup,create-team,lineups,standings,news,rules,prizes,contact,forgot,reset,verify,welcome,account}.html`, `a-courtside/{app.js,pages.js,theme.css}`.
- `shared/f27-v1.js`: the first placeholder rules, used by B and C only.
- `b-night/{index,team,schedule}.html`, `b-night/{app.js,theme.css}`.
- `c-statdesk/{index,team,schedule}.html`, `c-statdesk/{app.js,theme.css}`.
- `shared/f27.js`: data helpers, placeholder rules, squad state.
- `data/snapshot.js`: generated; public sports data only.
- `../scripts/export-mockup-data.ts`: read-only export. Rerun after a sync with `npx tsx design/scripts/export-mockup-data.ts`.
- `previews/*.png`: screenshots.
- No installs, and no changes to `src/`, `web/`, configs, the schema or the database.

## Verification

- Screenshots of every page at desktop and phone size: no console errors, no failed requests, no horizontal page scroll. Checked: dialog focus, tab arrow keys, sorting with `aria-sort`, login validation and redirect.
- `npm run typecheck` and `npm run lint` pass (run by a haiku subagent).
- No security or QA review yet: mockups only, no app code. That review runs when the chosen design is built.

## Next steps

1. Chris sends the game rules and the tech stack.
2. Plan the real Courtside front end: Vue per the global CLAUDE.md, the vue-development skill, Tailwind and fonts built locally (no CDN). Replace the placeholder rules.
3. Leagues come later.
