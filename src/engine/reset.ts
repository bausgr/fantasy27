// TESTING ONLY: "Reset the game to Round 1" on its own page of the admin panel (Chris, 2026-12-12), so a dry run can start
// again. Opt-in everywhere: only with ALLOW_GAME_RESET=true, and then only in development or on a Vercel Preview;
// never in Production (VERCEL_ENV=production) or on any other production server (NODE_ENV=production off Vercel),
// whatever the flag says. Everywhere else the route answers 404 and the menu link is hidden.
//
// One transaction for the current season: deletes scores, ranks, player performances and statistics, the live
// snapshots and the reminder log; clears the games' final flags; Rounds and Turns back to UPCOMING; prices back to
// their initial values; the game on Round 1, Turn 1, Trades open. Game players are never deleted and keep everything
// else (initial value, club, position, availability, active, locked): the imported initial values are the season's
// starting point and must survive any number of resets (Chris, 2026-12-14; a test guards this). Teams (`teams`):
// 'keep' = they stay (players, credits left, captain) with their scores zeroed and joined from Round 1; 'empty' = they
// stay but lose every player, captain and save, with the game budget as budget and bank (never saved again, so a new
// team's unlimited trades in Round 1; the season simulation, Chris 2026-12-18); 'delete' = removed, with the season's
// private and public leagues (otherwise those stay and start at Round 1). Lock times are not touched:
// Round 1's is in the past, so the engine locks it at the next tick. EuroLeague data (elg_*) stays, except the
// live snapshots.
import type { PrismaClient } from '../generated/prisma/client.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';

export function resetAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ALLOW_GAME_RESET !== 'true' || env.VERCEL_ENV === 'production') return false;
  return env.NODE_ENV !== 'production' || env.VERCEL_ENV === 'preview';
}

export type TeamsMode = 'keep' | 'empty' | 'delete';
export const TEAMS_MODES = ['keep', 'empty', 'delete'] as const satisfies readonly TeamsMode[];

export interface ResetResult {
  seasonCode: string;
  roundNumber: number;
  turnNumber: number;
  teamsDeleted: number;
  teamsKept: number;
  teamsEmptied: number;
  pricesReset: number;
}

type Db = Pick<PrismaClient, '$transaction'>;

export async function resetSeason(db: Db, options: { teams: TeamsMode }): Promise<ResetResult> {
  return db.$transaction(
    async (tx) => {
      const settings = await tx.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { id: true, seasonCode: true, budget: true } });
      if (!settings) throw new Error('There are no game settings yet.');
      const season = settings.seasonCode;
      const first = await tx.round.findFirst({
        where: { competition: DEFAULT_COMPETITION, seasonCode: season },
        orderBy: { number: 'asc' },
        select: { id: true, number: true, turns: { orderBy: { number: 'asc' }, take: 1, select: { id: true, number: true } } },
      });
      const firstTurn = first?.turns[0];
      if (!first || !firstTurn) throw new Error(`Season ${season} has no Rounds and Turns yet. Build them first.`);

      // Results of the season (children first).
      await tx.$executeRaw`DELETE FROM userteam_turns WHERE turn_id IN (SELECT t.id FROM turns t JOIN rounds r ON r.id = t.round_id WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season})`;
      await tx.$executeRaw`DELETE FROM userteam_rounds WHERE round_id IN (SELECT id FROM rounds WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season})`;
      await tx.$executeRaw`DELETE FROM round_reminders_log WHERE round_id IN (SELECT id FROM rounds WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season})`;
      await tx.$executeRaw`DELETE FROM players_performance WHERE season_code = ${season}`;
      await tx.$executeRaw`DELETE FROM players_statistics WHERE season_code = ${season}`;
      await tx.$executeRaw`DELETE FROM elg_live_stats WHERE game_code IN (SELECT game_code FROM elg_games WHERE season_code = ${season})`;
      await tx.$executeRaw`DELETE FROM elg_live_games WHERE game_code IN (SELECT game_code FROM elg_games WHERE season_code = ${season})`;

      // The schedule back to "nothing played yet".
      await tx.$executeRaw`
        UPDATE turn_games SET final_at = NULL, stats_final_at = NULL
         WHERE turn_id IN (SELECT t.id FROM turns t JOIN rounds r ON r.id = t.round_id WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season})`;
      await tx.$executeRaw`
        UPDATE turns SET status = 'UPCOMING', completed_at = NULL, lineups_at = NULL
         WHERE round_id IN (SELECT id FROM rounds WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season})`;
      await tx.$executeRaw`UPDATE rounds SET status = 'UPCOMING', completed_at = NULL WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
      const pricesReset = await tx.$executeRaw`
        UPDATE players SET price = initial_value
         WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season} AND initial_value IS NOT NULL AND price IS DISTINCT FROM initial_value`;

      // Every row, deactivated teams too (they stay deactivated); the counts are the active ones, except for deletes.
      // Teams: deleted (slots, Rounds and Turns cascade), emptied, or kept from Round 1 with no score.
      let teamsDeleted = 0;
      if (options.teams === 'delete') {
        await tx.$executeRaw`DELETE FROM leagues WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
        teamsDeleted = await tx.$executeRaw`DELETE FROM userteams WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
      } else if (options.teams === 'empty') {
        await tx.$executeRaw`
          DELETE FROM userteam_slots
           WHERE userteam_id IN (SELECT id FROM userteams WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season})`;
        await tx.$executeRaw`
          UPDATE userteams SET budget = ${settings.budget}, bank = ${settings.budget}, captain_player_id = NULL, formation = '2-2-1',
                 first_saved_at = NULL, joined_round_id = NULL, season_score = 0, global_rank = NULL, version = version + 1,
                 updated_at = now()
           WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
      } else {
        await tx.$executeRaw`
          UPDATE userteams SET season_score = 0, global_rank = NULL,
                 joined_round_id = CASE WHEN first_saved_at IS NULL THEN NULL ELSE ${first.id}::int END
           WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
      }
      if (options.teams !== 'delete') {
        await tx.$executeRaw`UPDATE leagues SET first_round_id = ${first.id}::int, updated_at = now() WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season}`;
        await tx.$executeRaw`
          UPDATE league_members m SET points_before = 0 FROM leagues l
           WHERE l.id = m.league_id AND l.competition = ${DEFAULT_COMPETITION} AND l.season_code = ${season}`;
      }
      const teamsKept = await tx.userteam.count({ where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: season } });

      await tx.gameSettings.update({
        where: { id: settings.id },
        data: {
          currentRoundId: first.id,
          currentTurnId: firstTurn.id,
          status: 'TRADES_OPEN',
          statusChangedAt: new Date(),
          lastLivePollAt: null,
          liveError: null,
        },
      });
      return { seasonCode: season, roundNumber: first.number, turnNumber: firstTurn.number, teamsDeleted, teamsKept, teamsEmptied: options.teams === 'empty' ? teamsKept : 0, pricesReset };
    },
    { timeout: 60_000 },
  );
}
