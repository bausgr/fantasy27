// /api/engine: the admin's Turn control page. requireAuth + requireAdmin; bodies parsed with Zod.
//   GET  /turn                     the current Turn: status, live switch, last poll, games, what blocks completion
//                                  (during a season simulation as it stood then: src/game/sim-view.ts)
//   POST /live-fetch               fetch the current Turn's live games now (a job)
//   POST /refetch-final/:gameCode  write one game's final stats again (a job; locked lines keep their edits)
//   POST /mark-final/:gameCode     a game the API never reports as played → final (its Turn can then move on)
//   POST /complete-turn            { turnId } → the completion job (409 unless Check results and all final)
//   POST /reset                    TESTING ONLY { confirm: 'RESET', teams: keep | empty | delete } → back to Round 1 (404 unless allowed)
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { assertNoSimulation, loadSimView, shownLock, shownTipOff } from '../game/sim-view.js';
import { startJob } from '../jobs/runner.js';
import { Conflict, NotFound, parseOrThrow } from '../lib/errors.js';
import { idParam } from '../lib/http.js';
import { syncGameStats } from '../sync/stats.js';
import { completionBlockers, pollLive } from './live.js';
import { resetAllowed, resetSeason, TEAMS_MODES } from './reset.js';
import { clearEngineCaches, completeTurn } from './sql.js';
import { effectiveStatus } from './status.js';
import { engineApi } from './ticker.js';

export const engineAdminRouter = Router();
engineAdminRouter.use(requireAuth, requireAdmin);

/** Settings straight from the database (not the 60 s cache): this page decides on them. */
function freshSettings() {
  return prisma.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: {
      seasonCode: true,
      status: true,
      statusChangedAt: true,
      liveEnabled: true,
      livePollMinutes: true,
      liveGraceMinutes: true,
      lastLivePollAt: true,
      liveError: true,
      currentRound: { select: { id: true, number: true, name: true } },
      currentTurn: { select: { id: true, number: true, lockAt: true, status: true, roundId: true } },
    },
  });
}

/** Lines whose PIR (as the engine computes it) differs from the API's valuation, per game: worth a look. */
async function pirMismatches(gameCodes: string[]): Promise<Map<string, number>> {
  if (gameCodes.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ game_code: string; n: number }[]>`
    SELECT game_code, count(*)::int AS n FROM elg_player_game_stats s
     WHERE game_code = ANY(${gameCodes}::text[]) AND time_played > 0
       AND (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
            - s.turnovers - s.blocks_against - s.fouls_commited
            - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3)
            - (s.free_throws_attempted - s.free_throws_made)) <> s.valuation
     GROUP BY game_code`;
  return new Map(rows.map((r) => [r.game_code, Number(r.n)]));
}

engineAdminRouter.get('/turn', async (_req, res) => {
  const settings = await freshSettings();
  const turn = settings?.currentTurn ?? null;
  if (!settings || !turn) {
    res.json({ settings, status: settings?.status ?? 'TRADES_OPEN', turn: null, games: [], blockers: [], warnings: [], canComplete: false, lastRound: false, lastJob: null, resetAllowed: resetAllowed(), simulation: null });
    return;
  }
  const [games, lastPolls, later, lastJob, sim] = await Promise.all([
    prisma.turnGame.findMany({
      where: { turnId: turn.id },
      select: {
        gameCode: true,
        outcome: true,
        finalAt: true,
        statsFinalAt: true,
        locked: true,
        game: {
          select: {
            game: true,
            tipOffAt: true,
            homeScore: true,
            awayScore: true,
            overtimes: true,
            gameStatus: true,
            played: true,
            statsSyncedAt: true,
            locked: true,
            home: { select: { code: true, name: true } },
            away: { select: { code: true, name: true } },
          },
        },
      },
    }),
    prisma.elgLiveGame.groupBy({ by: ['gameCode'], where: { game: { turnGame: { turnId: turn.id } } }, _max: { fetchedAt: true } }),
    prisma.turn.count({ where: { roundId: turn.roundId, number: { gt: turn.number } } }),
    prisma.job.findFirst({ where: { type: 'complete-turn' }, orderBy: { createdAt: 'desc' } }),
    loadSimView(settings.seasonCode),
  ]);
  const mismatches = await pirMismatches(games.map((g) => g.gameCode));
  const polled = new Map(lastPolls.map((p) => [p.gameCode, p._max.fetchedAt]));
  const status = effectiveStatus(settings);
  // During a season simulation the real results are stored already: until Check results the games are still to play
  // (or live: with their score, nothing final yet).
  const simulatedAhead = sim.active && status !== 'CHECK_LIVE_SCORES';
  const blockers =
    simulatedAhead && games.length > 0
      ? games.filter((g) => g.outcome === 'PLAYED').map((g) => `${g.gameCode}: no final stats yet.`).sort()
      : await completionBlockers(prisma, turn.id);
  // A played game without a tip-off time is never fetched live, so the Turn can't reach Check results by itself.
  const warnings = games
    .filter((g) => g.outcome === 'PLAYED' && !g.game.tipOffAt)
    .map((g) => `${g.gameCode}: no tip-off time, so it is never fetched live and the Turn can't move to Check results by itself. Set its tip-off on the game page, or mark it Postponed or Cancelled in Rounds and turns.`);
  const shown = games.map((g) => {
    const game = { ...g.game, tipOffAt: shownTipOff({ gameCode: g.gameCode, tipOffAt: g.game.tipOffAt }, sim) };
    if (!simulatedAhead) return { ...g, game };
    const score = status === 'GAME_LOCKED' ? {} : { homeScore: null, awayScore: null, overtimes: 0 };
    return { ...g, finalAt: null, statsFinalAt: null, game: { ...game, ...score, gameStatus: null, played: false, statsSyncedAt: null } };
  });
  const sorted = shown.sort((a, b) => (a.game.tipOffAt?.getTime() ?? Infinity) - (b.game.tipOffAt?.getTime() ?? Infinity) || a.gameCode.localeCompare(b.gameCode));
  const shownTurn = { ...turn, lockAt: shownLock(turn, sim) };
  res.json({
    settings: { ...settings, currentTurn: shownTurn },
    status,
    turn: shownTurn,
    games: sorted.map((g) => ({
      gameCode: g.gameCode,
      outcome: g.outcome,
      assignmentLocked: g.locked,
      finalAt: g.finalAt,
      statsFinalAt: g.statsFinalAt,
      lastPolledAt: polled.get(g.gameCode) ?? null,
      pirMismatches: simulatedAhead ? 0 : (mismatches.get(g.gameCode) ?? 0),
      ...g.game,
    })),
    blockers,
    warnings,
    canComplete: status === 'CHECK_LIVE_SCORES' && blockers.length === 0,
    /** Completing this Turn also completes the Round (final ranks, statistics, prices). */
    lastRound: later === 0,
    lastJob,
    resetAllowed: resetAllowed(),
    /** Where a season simulation in progress stands; null without one. */
    simulation: sim.active ? { round: settings.currentRound?.name ?? null, turn: turn.number } : null,
  });
});

engineAdminRouter.post('/live-fetch', async (req, res) => {
  const job = await startJob(prisma, 'live-fetch', req.user?.id, async (report) => {
    await report(10, 'Fetching the current Turn’s live games…');
    const result = await pollLive(prisma, engineApi());
    await clearEngineCaches();
    await report(100, `Fetched ${result.games} game(s), ${result.lines} stat line(s).${result.errors.length ? ` ${result.errors.length} failed.` : ''}`);
    return { ...result };
  });
  res.status(202).json(job);
});

const gameCodeParam = z.string().trim().regex(/^E\d{4}_\d{1,4}$/);

engineAdminRouter.post('/refetch-final/:gameCode', async (req, res) => {
  const code = gameCodeParam.safeParse(req.params.gameCode);
  if (!code.success) throw new NotFound('Game not found.');
  const tg = await prisma.turnGame.findUnique({
    where: { gameCode: code.data },
    select: { gameCode: true, turn: { select: { status: true } }, game: { select: { game: true, seasonCode: true, homeCode: true, awayCode: true } } },
  });
  if (!tg) throw new NotFound('This game is in no Turn.');
  // Its scores were made from the stats it has now: new raw stats would silently disagree with them.
  if (tg.turn.status === 'COMPLETED') throw new Conflict('This game\'s Turn is completed: its final stats can\'t be fetched again.');
  const job = await startJob(prisma, 'refetch-final', req.user?.id, async (report) => {
    await report(10, `Fetching the final stats of ${tg.gameCode}…`);
    const rows = await syncGameStats(prisma, engineApi(), tg.game.seasonCode, { gameCode: tg.gameCode, ...tg.game });
    if (rows === null) throw new Error(`The API has no stats for ${tg.gameCode} yet.`);
    const now = new Date();
    await prisma.turnGame.update({ where: { gameCode: tg.gameCode }, data: { statsFinalAt: now } });
    await clearEngineCaches();
    await report(100, `Final stats of ${tg.gameCode} written: ${rows} line(s).`);
    return { gameCode: tg.gameCode, lines: rows };
  });
  res.status(202).json(job);
});

// A game the API never reports as played keeps its Turn in Live games. "Mark final" stands in for the API's final
// whistle: it sets turn_games.final_at, so the tick moves to Check results once every game is final, and the
// poller writes the final stats after the grace period (or Re-fetch final stats does it at once). It never touches
// elg_games (score, played): the sync and the poller keep those as the API reports them.
engineAdminRouter.post('/mark-final/:gameCode', async (req, res) => {
  const code = gameCodeParam.safeParse(req.params.gameCode);
  if (!code.success) throw new NotFound('Game not found.');
  const [settings, tg] = await Promise.all([
    freshSettings(),
    prisma.turnGame.findUnique({ where: { gameCode: code.data }, select: { gameCode: true, turnId: true, outcome: true, finalAt: true, game: { select: { tipOffAt: true } } } }),
  ]);
  if (!tg) throw new NotFound('This game is in no Turn.');
  if (!settings?.currentTurn || settings.currentTurn.id !== tg.turnId) throw new Conflict('Only games of the current Turn can be marked final.');
  const status = effectiveStatus(settings);
  if (status !== 'GAME_LOCKED' && status !== 'CHECK_LIVE_SCORES') throw new Conflict('Games can be marked final only after the lock.');
  if (tg.outcome !== 'PLAYED') throw new Conflict('This game is postponed or cancelled.');
  if (!tg.game.tipOffAt || tg.game.tipOffAt.getTime() > Date.now()) throw new Conflict('This game hasn\'t tipped off yet.');
  const now = new Date();
  const { count } = await prisma.turnGame.updateMany({ where: { gameCode: tg.gameCode, finalAt: null }, data: { finalAt: now } });
  if (count === 0) throw new Conflict('This game is already final.');
  // No job row for this one: the server log records who did it.
  console.log(`Turn control: ${tg.gameCode} marked final by user ${req.user?.id ?? '?'} at ${now.toISOString()}`);
  await clearEngineCaches();
  res.json({ gameCode: tg.gameCode, finalAt: now });
});

const completeBody = z.object({ turnId: idParam });

/** The job's last line: what completion did and what is open now. */
export function completionMessage(turnNumber: number, roundNumber: number | null, lastTurn: boolean, status: string): string {
  const done = lastTurn ? `Turn ${turnNumber} and Round ${roundNumber ?? '?'} completed.` : `Turn ${turnNumber} completed.`;
  const next = lastTurn ? `Round ${(roundNumber ?? 0) + 1}` : `Turn ${turnNumber + 1}`;
  switch (status) {
    case 'SUBS_OPEN':
      return `${done} Substitutions open for Turn ${turnNumber + 1}.`;
    case 'TRADES_OPEN':
      return `${done} Trades open for ${next}.`;
    case 'GAME_LOCKED':
      return `${done} ${lastTurn ? `${next}, Turn 1` : next} locked at once: its lock time has passed.`;
    case 'SEASON_OVER':
      return `${done} The season is over.`;
    default:
      return done;
  }
}

engineAdminRouter.post('/complete-turn', async (req, res) => {
  const { turnId } = parseOrThrow(completeBody, req.body);
  const settings = await freshSettings();
  const turn = settings?.currentTurn;
  if (!settings || !turn || turn.id !== turnId) throw new Conflict('This is not the current Turn any more. Reload the page.');
  if (effectiveStatus(settings) !== 'CHECK_LIVE_SCORES') throw new Conflict('A Turn can be completed only in Check results.');
  const blockers = await completionBlockers(prisma, turn.id);
  if (blockers.length > 0) throw new Conflict(`Not every game has its final stats: ${blockers.join(' ')}`);
  const roundNumber = settings.currentRound?.number ?? null;
  const later = await prisma.turn.count({ where: { roundId: turn.roundId, number: { gt: turn.number } } });
  const job = await startJob(prisma, 'complete-turn', req.user?.id, async (report) => {
    await report(10, later === 0 ? `Completing Turn ${turn.number} and Round ${roundNumber}…` : `Completing Turn ${turn.number}…`);
    const status = await completeTurn(prisma, turn.id);
    await clearEngineCaches();
    await report(100, completionMessage(turn.number, roundNumber, later === 0, status));
    return { turnId: turn.id, turnNumber: turn.number, round: roundNumber, status };
  });
  res.status(202).json(job);
});

// ---------------------------------------------------------------------------------------------------------------
// TESTING ONLY: back to Round 1 so a dry run can start again (src/engine/reset.ts). Hidden and 404 in Production.
const resetBody = z.object({ confirm: z.literal('RESET'), teams: z.enum(TEAMS_MODES).default('keep') });

engineAdminRouter.post('/reset', async (req, res) => {
  if (!resetAllowed()) throw new NotFound('Not found.');
  const { teams } = parseOrThrow(resetBody, req.body);
  await assertNoSimulation('The game can be reset');
  const job = await startJob(prisma, 'reset-season', req.user?.id, async (report) => {
    await report(10, 'Resetting the game to Round 1…');
    const result = await resetSeason(prisma, { teams });
    await clearEngineCaches();
    await report(
      100,
      `Back to Round ${result.roundNumber}, Turn ${result.turnNumber}, Trades open. ${result.pricesReset} price(s) back to their initial value; ` +
        (teams === 'delete'
          ? `${result.teamsDeleted} team(s) deleted.`
          : teams === 'empty'
            ? `${result.teamsEmptied} team(s) emptied.`
            : `${result.teamsKept} team(s) kept with no score.`),
    );
    return { ...result };
  });
  res.status(202).json(job);
});
