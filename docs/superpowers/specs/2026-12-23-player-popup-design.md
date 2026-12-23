# Player pop-up and club abbreviations

Approved by Chris on 2026-12-23. Mockup: `design/mockups/player-popup/index.html` (real data, Rounds 1–17).

## Why
A manager decides on a player from his form, prices and next games. The old player card showed five scores and no prices. Clubs also had two sets of abbreviations (MAD on Home, RMB in Stats).

## What
- **Abbreviations:** the player app shows the Stats page's code (`elg_teams.tv_code`, else `code`) everywhere, also in the crest fallback. `code` stays the key in every payload; the label travels beside it (`tag`, `teamTag`, `opponentTag`, `favouriteTeamTag`). The admin panel keeps the raw codes (database keys).
- **Pop-up:** replaces the content of `PlayerCardDialog`, opened from the court, bench, players list, Stats, Lineups and other teams.
  - Head: credits, average FPT, gain (price − initial value), picked %. My player: Captain (starters), Substitute (the old "Move to" list), Sell. Players list: Buy. An action the rules don't allow now is hidden (Buy is disabled).
  - Info: next 5 games, trend per Round with last 5 / last 10 averages, Round by Round table.
  - Game: result and how the points add up; opens on the last game he played, arrows and table rows lead to the others.
  - Head coach: the same, scored on his club's results.

## Rules
- Averages leave out games he didn't play (as Stats and the engine do); those show "DNP". The players list average follows the same rule.
- DNP rows: his club's played games while he was on its roster, once the game's stats are stored.
- CR and PLUS come from `players_statistics` (written when a Round is completed), never recalculated; "–" where there is no row.
- Final games only: live points stay on the court.

## Approaches considered
- **Extend `GET /api/public/players/:code/card` (chosen):** one small request per player, carries starts and prices.
- Read it from the season stats payload in the browser: no request, but 400 KB for one player, and it has no prices or starts.
- A separate history endpoint: two requests for one pop-up.
