// One tick: a short check of the clock (Chris asked for the explanation in the Phase 6 plan). In order:
//   1. the current Turn's lock time has passed in an open status → lock it (statuses, lineup snapshots);
//   2. games on (Game locked or Check live scores), live switch on, poll interval gone → fetch the live games;
//   3. every game of the Turn final → Check live scores;
//   4. a Round's first lock less than 24 h away → claim the next batch of Round reminders; runTick sends it after
//      the advisory lock is released, within a time budget, so emails never delay steps 1–3;
//   5. injury scraper on, an open status (Trades open or Substitutions open) and its interval gone → claim a run
//      (Phase 7); runTick fetches the report after the advisory lock, like the reminders.
// Most ticks do nothing and take a few milliseconds. Only one runs at a time across servers: each tick holds a
// Postgres transaction-level advisory lock, and a second server's tick finds it taken and skips.
import type { Db } from '../db.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { allGamesFinal, pollLive, type LiveResult } from './live.js';
import { runInjuries, type InjuryRunResult } from '../injuries/run.js';
import { claimRoundReminders, deliverRoundReminders, type ReminderBatch } from './reminders.js';
import { clearEngineCaches, lockTurn } from './sql.js';
import { isLockedStatus, lockReached } from './status.js';

/** The advisory lock key of the tick (any fixed bigint; "F27" + 1). */
export const TICK_LOCK_KEY = 4_627_001;
const MINUTE = 60_000;

export interface TickResult {
  skipped?: 'busy';
  locked?: { turnId: number; snapshots: number };
  live?: LiveResult;
  checkLiveScores?: boolean;
  reminders?: number;
  /** Claimed in the tick, sent by runTick after the lock (not part of the result it returns). */
  reminderBatch?: ReminderBatch;
  /** An injury run was claimed in the tick; runTick runs it after the lock. */
  injuryDue?: boolean;
  injuries?: InjuryRunResult;
  errors: string[];
}

async function step<T>(name: string, errors: string[], run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    errors.push(`${name}: ${message}`);
    console.error(`Tick step "${name}" failed:`, error);
    return undefined;
  }
}

const loadSettings = (db: Db) =>
  db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: {
      status: true,
      liveEnabled: true,
      livePollMinutes: true,
      lastLivePollAt: true,
      injuryScraperEnabled: true,
      injuryScraperMinutes: true,
      currentTurn: { select: { id: true, lockAt: true } },
    },
  });

/** The steps of one tick, without the advisory lock (tests call this directly). */
export async function tickSteps(db: Db, api: EuroleagueApi, now: Date = new Date()): Promise<TickResult> {
  const result: TickResult = { errors: [] };
  let settings = await loadSettings(db);
  if (!settings) return result;

  // 1. The lock, at its time (users were already refused from that second by effectiveStatus).
  const turn = settings.currentTurn;
  if (turn && !isLockedStatus(settings.status) && lockReached(turn.lockAt, now)) {
    const snapshots = await step('lock', result.errors, () => lockTurn(db, turn.id));
    if (snapshots !== undefined) {
      result.locked = { turnId: turn.id, snapshots };
      await clearEngineCaches();
      settings = await loadSettings(db);
      if (!settings) return result;
    }
  }

  // 2. Live scores while games are on or their final stats are still coming in.
  const due =
    settings.lastLivePollAt === null || now.getTime() - new Date(settings.lastLivePollAt).getTime() >= settings.livePollMinutes * MINUTE - 5_000;
  if (settings.currentTurn && isLockedStatus(settings.status) && settings.liveEnabled && due) {
    const live = await step('live', result.errors, () => pollLive(db, api, now));
    if (live) {
      result.live = live;
      await clearEngineCaches();
    }
  }

  // 3. Every game final → Check live scores (only from Game locked; Chris starts the completion).
  const current = settings.currentTurn;
  if (current && settings.status === 'GAME_LOCKED') {
    const switched = await step('check', result.errors, async () => {
      if (!(await allGamesFinal(db, current.id))) return false;
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, status: 'GAME_LOCKED', currentTurnId: current.id },
        data: { status: 'CHECK_LIVE_SCORES', statusChangedAt: now },
      });
      return count > 0;
    });
    if (switched) {
      result.checkLiveScores = true;
      await clearEngineCaches();
    }
  }

  // 4. Round reminders: claimed here, sent by runTick once the lock is released.
  const claimed = await step('reminders', result.errors, () => claimRoundReminders(db, now));
  if (claimed) result.reminderBatch = claimed;

  // 5. Injuries: only while users can act on them (an open status before the lock). The claim moves
  //    injury_last_run_at forward first, so a second server (or a slow run) never starts the same run twice. So the
  //    panel's "Last run" shows the claim while the run is still going, and a crash after the claim waits a full
  //    interval for the next try (Run now starts one at once). The run writes the time again when it ends.
  const open = (settings.status === 'TRADES_OPEN' || settings.status === 'SUBS_OPEN') && !lockReached(settings.currentTurn?.lockAt, now);
  if (settings.injuryScraperEnabled && open) {
    const due = await step('injuries', result.errors, async () => {
      const cutoff = new Date(now.getTime() - settings!.injuryScraperMinutes * MINUTE + 5_000);
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, injuryScraperEnabled: true, OR: [{ injuryLastRunAt: null }, { injuryLastRunAt: { lte: cutoff } }] },
        data: { injuryLastRunAt: now },
      });
      return count > 0;
    });
    if (due) result.injuryDue = true;
  }
  return result;
}

/** One tick under the advisory lock. A tick that finds the lock taken answers { skipped: 'busy' }. */
export async function runTick(
  db: Db,
  api: EuroleagueApi,
  now: () => Date = () => new Date(),
  deps: { runInjuries: (db: Db) => Promise<InjuryRunResult> } = { runInjuries: (d) => runInjuries(d) },
): Promise<TickResult> {
  const result: TickResult = await db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${TICK_LOCK_KEY}::bigint) AS locked`;
      if (!row?.locked) return { skipped: 'busy', errors: [] } satisfies TickResult;
      return tickSteps(db, api, now());
    },
    // A live poll makes a few API calls per game (with the request delay): allow minutes, not Prisma's 5 s.
    { maxWait: 10_000, timeout: 10 * MINUTE },
  );
  // The reminder emails, outside the transaction and its advisory lock (their log rows are already claimed).
  const { reminderBatch, injuryDue, ...rest } = result;
  if (reminderBatch) {
    const sent = await step('reminders', rest.errors, () => deliverRoundReminders(db, reminderBatch));
    if (sent) rest.reminders = sent;
  }
  // The injury report, also outside the lock (a slow page never holds up the next tick's lock check).
  if (injuryDue) {
    const injuries = await step('injuries', rest.errors, () => deps.runInjuries(db));
    if (injuries) rest.injuries = injuries;
  }
  return rest;
}

/** A short line for the log when a tick did something; null when it didn't. */
export function describeTick(result: TickResult): string | null {
  const parts: string[] = [];
  if (result.locked) parts.push(`locked Turn ${result.locked.turnId} (${result.locked.snapshots} lineups)`);
  if (result.live && (result.live.games > 0 || result.live.finalStats.length > 0)) {
    parts.push(`live: ${result.live.games} games, ${result.live.lines} lines, final stats ${result.live.finalStats.length}`);
  }
  if (result.checkLiveScores) parts.push('all games final: Check live scores');
  if (result.reminders) parts.push(`${result.reminders} Round reminders`);
  if (result.injuries) parts.push(`injuries: ${result.injuries.rows} rows, ${result.injuries.changed} changed`);
  if (result.errors.length > 0) parts.push(`errors: ${result.errors.join('; ')}`);
  return parts.length > 0 ? `Tick: ${parts.join(', ')}` : null;
}
