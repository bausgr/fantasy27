# The admin panel during a season simulation

Approved by Chris, 2026-12-25: first Turn control and Rounds and turns, then every other page that shows simulated data.

## Turn control and Rounds and turns

**Why.** Both pages read the database directly, so during a simulation Turn control shows the final scores of games not
"played" yet, and Rounds and turns shows the lock times and tip-offs the simulation moved into the future.

**Design.** Presentation only, on `src/game/sim-view.ts`; nothing in the database changes, nothing changes without a simulation.
- Both pages show the real lock times and tip-offs (from `f27_sim.saved_state`) and a note with the simulated Round and Turn.
- Turn control, by mode: Trades/Substitutions open = Not started, no score or checks; Live games = Live, with the score
  (the full final score at once: there is no minute-by-minute data); Check results = as stored. Complete Turn stays.
  Fetch live now, Re-fetch final stats and Mark final are hidden.
- Rounds and turns: "Played" only for games reached. View-only: every write to `/api/rounds` and `/api/turns` answers 409,
  since a real (past) lock time saved now would lock the Turn at once and the end of the simulation overwrites it.

**Approaches.** (1) Simulate the answers on the server through the existing view: chosen, one source of truth, as the public
pages and the dashboard. (2) Hide in the browser: the results would still be sent. (3) Change the stored data: risks the season.

## The other pages

Same approach: the server answers as of the simulated Turn, only for the game's own season; the tables stay as they are.
Every page has the same note. Changes that the end of the simulation would undo, or that would break it, answer 409 and
aren't offered.

| Page | During a simulation |
|---|---|
| Games, one game, Player stats | Games not reached have no score or stat lines; view-only |
| Players, one player | Clubs, game log and averages of the simulated Round; personal details can still be changed |
| Rosters | The squads of the simulated Round; view-only |
| Game players | Everyone Ready; no build; price and other edits stay, and a save sends only the changed fields |
| EuroLeague API | No fetches |
| Game settings | Season, Round, Turn and status can't be changed; the rest can |
| Turn control | No "Reset to Round 1" (the simulation has its own) |
| Dashboard | The next lock is the Turn's real one |
| Injuries | Today's real report, with a note: older reports aren't stored |

**Unchanged.** Teams, Missing prices and Userteams (nothing to hide, or already simulated), Season simulation, News, Prizes,
Rules, Messages, Jobs, Users.
