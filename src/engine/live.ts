// The live poller (Phase 6). It fetches ONLY the current Turn's games that have tipped off: one small header call
// (score, status, overtimes) and the stats call per game. Snapshots go into the insert-only elg_live_games and
// elg_live_stats (nothing is overwritten); the elg_games score and status follow the header unless the row is
// locked. A game that reports final keeps being fetched for the grace period (live_grace_minutes), then its final
// stats are written through the normal sync path for that game only.
import type { Db } from '../db.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { describeError } from '../sync/errors.js';
import { extraPeriodCount, overtimePoints } from '../sync/mappers.js';
import { syncGameStats } from '../sync/stats.js';

export interface LiveResult {
  /** Games fetched live this run. */
  games: number;
  /** Stat lines stored as snapshots. */
  lines: number;
  /** Games that reported final for the first time. */
  finals: string[];
  /** Games whose final stats were written (grace period over). */
  finalStats: string[];
  /** One line per game that failed (also kept in game_settings.live_error). */
  errors: string[];
}

const MINUTE = 60_000;

const liveScore = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

/** One poll of the current Turn. Never throws for a single game: failures are collected in `errors`. */
export async function pollLive(db: Db, api: EuroleagueApi, now: Date = new Date()): Promise<LiveResult> {
  const result: LiveResult = { games: 0, lines: 0, finals: [], finalStats: [], errors: [] };
  const settings = await db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: { seasonCode: true, currentTurnId: true, liveGraceMinutes: true },
  });
  if (!settings?.currentTurnId) return result;
  const graceMs = settings.liveGraceMinutes * MINUTE;

  const games = await db.turnGame.findMany({
    where: { turnId: settings.currentTurnId, outcome: 'PLAYED', statsFinalAt: null, game: { tipOffAt: { lte: now } } },
    select: {
      gameCode: true,
      finalAt: true,
      game: { select: { game: true, seasonCode: true, homeCode: true, awayCode: true, locked: true } },
    },
    orderBy: { gameCode: 'asc' },
  });

  for (const tg of games) {
    const { game } = tg;
    try {
      // Grace period over: the final stats, once, through the sync path. Retried next tick if the API has none yet.
      if (tg.finalAt && now.getTime() - new Date(tg.finalAt).getTime() >= graceMs) {
        const rows = await syncGameStats(db, api, game.seasonCode, { gameCode: tg.gameCode, game: game.game, homeCode: game.homeCode, awayCode: game.awayCode });
        if (rows !== null) {
          await db.turnGame.update({ where: { gameCode: tg.gameCode }, data: { statsFinalAt: now } });
          result.finalStats.push(tg.gameCode);
        }
        continue;
      }

      const header = await api.getGame(game.seasonCode, game.game);
      if (header) {
        const homeScore = liveScore(header.local.score);
        const awayScore = liveScore(header.road.score);
        const overtimes = extraPeriodCount(header.local, header.road);
        const gameStatus = header.gameStatus ?? null;
        await db.elgLiveGame.create({ data: { gameCode: tg.gameCode, fetchedAt: now, homeScore, awayScore, gameStatus, overtimes } });
        if (!game.locked) {
          await db.elgGame.update({
            where: { gameCode: tg.gameCode },
            data: {
              homeScore,
              awayScore,
              overtimes,
              homeOtPoints: overtimePoints(header.local),
              awayOtPoints: overtimePoints(header.road),
              gameStatus,
              ...(header.played && { played: true }),
            },
          });
        }
        if (header.played && !tg.finalAt) {
          await db.turnGame.update({ where: { gameCode: tg.gameCode }, data: { finalAt: now } });
          result.finals.push(tg.gameCode);
        }
      }

      const stats = await api.getGameStats(game.seasonCode, game.game);
      if (stats) {
        const sides = [
          { lines: stats.local.players, teamCode: game.homeCode, isHome: true },
          { lines: stats.road.players, teamCode: game.awayCode, isHome: false },
        ];
        const data = sides.flatMap((side) =>
          side.lines.map(({ player, stats: s }) => ({
            gameCode: tg.gameCode,
            playerCode: player.person.code,
            teamCode: side.teamCode,
            isHome: side.isHome,
            fetchedAt: now,
            timePlayed: s.timePlayed,
            valuation: s.valuation,
            points: s.points,
            totalRebounds: s.totalRebounds,
            assistances: s.assistances,
            steals: s.steals,
            blocksFavour: s.blocksFavour,
            foulsReceived: s.foulsReceived,
            turnovers: s.turnovers,
            blocksAgainst: s.blocksAgainst,
            foulsCommited: s.foulsCommited,
            fieldGoalsMade2: s.fieldGoalsMade2,
            fieldGoalsAttempted2: s.fieldGoalsAttempted2,
            fieldGoalsMade3: s.fieldGoalsMade3,
            fieldGoalsAttempted3: s.fieldGoalsAttempted3,
            freeThrowsMade: s.freeThrowsMade,
            freeThrowsAttempted: s.freeThrowsAttempted,
          })),
        );
        if (data.length > 0) await db.elgLiveStat.createMany({ data });
        result.lines += data.length;
      }
      result.games += 1;
    } catch (error) {
      result.errors.push(`${tg.gameCode}: ${describeError(error).split('\n')[0]}`);
    }
  }

  // The poll's end (never before its start): the tick's next claim counts the interval from here, so a slow poll is
  // only overlapped by the next one when it alone takes longer than the whole interval.
  const endedAt = new Date(Math.max(now.getTime(), Date.now()));
  await db.gameSettings.update({
    where: { competition: DEFAULT_COMPETITION },
    data: { lastLivePollAt: endedAt, liveError: result.errors.length > 0 ? result.errors.join('; ').slice(0, 1000) : null },
  });
  return result;
}

/** Whether every game of the Turn is over: final, or postponed/cancelled. A Turn without games never is. */
export async function allGamesFinal(db: Db, turnId: number): Promise<boolean> {
  const games = await db.turnGame.findMany({ where: { turnId }, select: { outcome: true, finalAt: true } });
  return games.length > 0 && games.every((g) => g.outcome !== 'PLAYED' || g.finalAt !== null);
}

/**
 * What still stops "Complete Turn": played games without their final stats (stats_synced_at; the same check as
 * f27_complete_turn). Empty when completion can start.
 */
export async function completionBlockers(db: Db, turnId: number): Promise<string[]> {
  const games = await db.turnGame.findMany({
    where: { turnId },
    select: { gameCode: true, outcome: true, statsFinalAt: true, game: { select: { statsSyncedAt: true } } },
    orderBy: { gameCode: 'asc' },
  });
  if (games.length === 0) return ['This Turn has no games.'];
  const blockers: string[] = [];
  for (const g of games) {
    if (g.outcome !== 'PLAYED') continue;
    if (g.game.statsSyncedAt === null) blockers.push(`${g.gameCode}: no final stats yet.`);
    // Stats written by the sync at the final whistle aren't final yet: completion waits for the engine's write after
    // the grace period (or Re-fetch final stats), so the API's late corrections are in. Completion can't be undone.
    else if (g.statsFinalAt === null)
      blockers.push(`${g.gameCode}: final stats not confirmed yet (the grace period after the final whistle is still running, or use Re-fetch final stats).`);
  }
  return blockers;
}
