// One tick: a short check of the clock (Chris asked for the explanation in the Phase 6 plan). In two parts.
// Under the lock (database only, a few milliseconds, on one connection):
//   1. the current Turn's lock time has passed in an open status → close it (the statuses: no team can change any more);
//   2. games on (Live games or Check results), live switch on, poll interval gone → claim a live poll by moving
//      last_live_poll_at forward;
//   3. a Round's first lock less than 24 h away → claim the next batch of Round reminders;
//   4. injury scraper on, an open status (Trades open or Substitutions open) and its interval gone → claim a run;
//   4b. EuroLeague news on and its interval gone, in any status → claim a run.
// After the lock (may take minutes, holds no transaction open):
//   0. a closed Turn without all its lineups (closed just now, or a server stopped while storing them) → store them in
//      portions and score the Round's earlier Turns again (about a minute at 150,000 teams, too long for the claims);
//   5. the claimed live poll, then every game of the Turn final → Check results (a conditional update, safe
//      without the lock);
//   6. the claimed reminder emails, within a time budget;
//   7. the claimed injury run;
//   7b. the claimed news run: only started here, as a job, so a slow news site never holds up the next tick;
//   8. members of private and public leagues without points_before, once the league's first Round is the current one
//      (one UPDATE that usually finds nothing, src/leagues/rounds.ts).
// Most ticks do nothing and take a few milliseconds. Only one server runs the claims at a time: they hold a Postgres
// transaction-level advisory lock, and a second server's tick finds it taken and skips. Each claim is a conditional
// write: a claimed reminder batch or injury run is never started twice. The next live poll is due one interval after
// the previous poll ended (pollLive writes its end time), so polls overlap only when one poll alone takes longer than
// the whole interval (at least 1 minute); that costs duplicate snapshots and API calls, not wrong scores (live scores
// read the newest snapshot, final stats are upserts).
import type { Db, DbClient } from '../db.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { fillPointsBefore } from '../leagues/rounds.js';
import { invalidate } from '../lib/cache.js';
import { simulationRunning } from '../jobs/runner.js';
import { scratchExists } from '../sim/liveness.js';
import { allGamesFinal, pollLive, type LiveResult } from './live.js';
import { runInjuries, type InjuryRunResult } from '../injuries/run.js';
import { startNewsRun } from '../news/run.js';
import { claimRoundReminders, deliverRoundReminders, type ReminderBatch } from './reminders.js';
import { clearEngineCaches, closeTurn, storeLineups } from './sql.js';
import { isLockedStatus, lockReached } from './status.js';

/** The advisory lock key of the tick (any fixed bigint; "F27" + 1). */
export const TICK_LOCK_KEY = 4_627_001;
/** The claims only touch the database: a claim transaction this long means something is stuck. */
export const TICK_CLAIM_TIMEOUT_MS = 30_000;
const MINUTE = 60_000;

export interface TickResult {
  /** 'busy': another server holds the tick lock; 'simulation': a season simulation is running (src/sim/). */
  skipped?: 'busy' | 'simulation';
  /** The Turn this tick closed. */
  locked?: number;
  /** Lineups stored by this tick, for the Turn it closed or one an earlier tick left halfway. */
  lineups?: number;
  live?: LiveResult;
  checkLiveScores?: boolean;
  reminders?: number;
  injuries?: InjuryRunResult;
  /** A EuroLeague news run was started (a job: its result is on the News page). */
  newsStarted?: boolean;
  /** League members whose points before the league's first Round were filled in. */
  leagueMembers?: number;
  errors: string[];
}

/** What the claims under the lock leave for the slow steps after it. */
export interface TickClaims {
  /** The Turn closed in these claims. */
  locked?: number;
  /** The current Turn is closed but not all its lineups are stored. */
  lineupsDue?: number;
  /** A live poll was claimed (last_live_poll_at moved forward). */
  liveDue?: boolean;
  /** The current Turn and status at the end of the claims (for the Check results switch). */
  turnId?: number;
  status?: string;
  reminderBatch?: ReminderBatch;
  injuryDue?: boolean;
  newsDue?: boolean;
  errors: string[];
}

export interface TickDeps {
  runInjuries: (db: Db) => Promise<InjuryRunResult>;
  startNews: (db: Db) => Promise<boolean>;
}
const defaultDeps: TickDeps = { runInjuries: (d) => runInjuries(d), startNews: (d) => startNewsRun(d) };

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

/**
 * One claim, in its own savepoint: in Postgres a failed statement aborts the whole transaction, so without it one
 * failing claim would undo the others (and the tick would still act on them). A failed claim is undone alone and
 * reported. If the savepoint itself can't be set or undone, this throws: the tick then acts on nothing.
 */
async function claim<T>(db: DbClient, name: string, errors: string[], run: () => Promise<T>): Promise<T | undefined> {
  await db.$executeRaw`SAVEPOINT f27_claim`;
  const done = await step(name, errors, async () => ({ value: await run() }));
  if (!done) {
    await db.$executeRaw`ROLLBACK TO SAVEPOINT f27_claim`;
    return undefined;
  }
  await db.$executeRaw`RELEASE SAVEPOINT f27_claim`;
  return done.value;
}

const loadSettings = (db: DbClient) =>
  db.gameSettings.findUnique({
    where: { competition: DEFAULT_COMPETITION },
    select: {
      status: true,
      liveEnabled: true,
      livePollMinutes: true,
      lastLivePollAt: true,
      injuryScraperEnabled: true,
      injuryScraperMinutes: true,
      newsFetchEnabled: true,
      newsFetchMinutes: true,
      currentTurn: { select: { id: true, lockAt: true, status: true, lineupsAt: true } },
    },
  });

/** Steps 1–4: the database-only claims, each in a savepoint (needs a transaction's client: runTick's, under the advisory lock). */
export async function tickClaims(db: DbClient, now: Date = new Date()): Promise<TickClaims> {
  const claims: TickClaims = { errors: [] };
  let settings = await loadSettings(db);
  if (!settings) return claims;

  // 1. The lock, at its time (users were already refused from that second by effectiveStatus).
  const turn = settings.currentTurn;
  if (turn && !isLockedStatus(settings.status) && lockReached(turn.lockAt, now)) {
    const closed = await claim(db, 'lock', claims.errors, async () => {
      await closeTurn(db, turn.id);
      return true;
    });
    if (closed) {
      claims.locked = turn.id;
      settings = await loadSettings(db);
      if (!settings) return claims;
    }
  }
  claims.turnId = settings.currentTurn?.id;
  claims.status = settings.status;
  // Not in an open status: teams could still change (the panel can set a Turn to locked by hand).
  if (isLockedStatus(settings.status) && settings.currentTurn?.status === 'LOCKED' && settings.currentTurn.lineupsAt === null) {
    claims.lineupsDue = settings.currentTurn.id;
  }

  // 2. A live poll while games are on or their final stats are still coming in: claimed here, run after the lock.
  const pollMs = settings.livePollMinutes * MINUTE - 5_000;
  const due = settings.lastLivePollAt === null || now.getTime() - new Date(settings.lastLivePollAt).getTime() >= pollMs;
  if (settings.currentTurn && isLockedStatus(settings.status) && settings.liveEnabled && due) {
    const claimed = await claim(db, 'live', claims.errors, async () => {
      const cutoff = new Date(now.getTime() - pollMs);
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, OR: [{ lastLivePollAt: null }, { lastLivePollAt: { lte: cutoff } }] },
        data: { lastLivePollAt: now },
      });
      return count > 0;
    });
    if (claimed) claims.liveDue = true;
  }

  // 3. Round reminders: claimed here, sent once the lock is released.
  const batch = await claim(db, 'reminders', claims.errors, () => claimRoundReminders(db, now));
  if (batch) claims.reminderBatch = batch;

  // 4. Injuries: only while users can act on them (an open status before the lock). The claim moves
  //    injury_last_run_at forward first, so a second server (or a slow run) never starts the same run twice. So the
  //    panel's "Last run" shows the claim while the run is still going, and a crash after the claim waits a full
  //    interval for the next try (Run now starts one at once). The run writes the time again when it ends.
  const open = (settings.status === 'TRADES_OPEN' || settings.status === 'SUBS_OPEN') && !lockReached(settings.currentTurn?.lockAt, now);
  if (settings.injuryScraperEnabled && open) {
    const minutes = settings.injuryScraperMinutes;
    const injuryDue = await claim(db, 'injuries', claims.errors, async () => {
      const cutoff = new Date(now.getTime() - minutes * MINUTE + 5_000);
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, injuryScraperEnabled: true, OR: [{ injuryLastRunAt: null }, { injuryLastRunAt: { lte: cutoff } }] },
        data: { injuryLastRunAt: now },
      });
      return count > 0;
    });
    if (injuryDue) claims.injuryDue = true;
  }

  // 4b. EuroLeague news, in any status (Chris, 2026-12-31: nobody's team depends on it). Claimed like the injuries.
  if (settings.newsFetchEnabled) {
    const minutes = settings.newsFetchMinutes;
    const newsDue = await claim(db, 'news', claims.errors, async () => {
      const cutoff = new Date(now.getTime() - minutes * MINUTE + 5_000);
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, newsFetchEnabled: true, OR: [{ newsLastRunAt: null }, { newsLastRunAt: { lte: cutoff } }] },
        data: { newsLastRunAt: now },
      });
      return count > 0;
    });
    if (newsDue) claims.newsDue = true;
  }
  return claims;
}

/** What the claims left, outside any transaction (the lineups, network calls, emails). */
export async function tickAfterClaims(
  db: Db,
  api: EuroleagueApi,
  claims: TickClaims,
  now: Date = new Date(),
  deps: TickDeps = defaultDeps,
): Promise<TickResult> {
  const result: TickResult = { errors: [...claims.errors] };
  if (claims.locked !== undefined) {
    result.locked = claims.locked;
    await clearEngineCaches();
  }

  // The lineups of the lock. If this fails or the server stops, the next tick goes on (turns.lineups_at is still empty).
  const lineupsDue = claims.lineupsDue;
  if (lineupsDue !== undefined) {
    const stored = await step('lineups', result.errors, () => storeLineups(db, lineupsDue));
    if (stored !== undefined) {
      result.lineups = stored;
      await clearEngineCaches();
    }
  }

  // 5. The live poll, then every game final → Check results (only from Live games; Chris starts the completion).
  if (claims.liveDue) {
    const live = await step('live', result.errors, () => pollLive(db, api, now));
    if (live) {
      result.live = live;
      await clearEngineCaches();
    }
  }
  const turnId = claims.turnId;
  if (turnId !== undefined && claims.status === 'GAME_LOCKED') {
    const switched = await step('check', result.errors, async () => {
      if (!(await allGamesFinal(db, turnId))) return false;
      const { count } = await db.gameSettings.updateMany({
        where: { competition: DEFAULT_COMPETITION, status: 'GAME_LOCKED', currentTurnId: turnId },
        data: { status: 'CHECK_LIVE_SCORES', statusChangedAt: now },
      });
      return count > 0;
    });
    if (switched) {
      result.checkLiveScores = true;
      await clearEngineCaches();
    }
  }

  // 6. The reminder emails (their log rows are already claimed).
  const batch = claims.reminderBatch;
  if (batch) {
    const sent = await step('reminders', result.errors, () => deliverRoundReminders(db, batch));
    if (sent) result.reminders = sent;
  }
  // 7. The injury report (a slow page never holds up the next tick's claims).
  if (claims.injuryDue) {
    const injuries = await step('injuries', result.errors, () => deps.runInjuries(db));
    if (injuries) result.injuries = injuries;
  }
  // 7b. EuroLeague news, in the background.
  if (claims.newsDue && (await step('news', result.errors, () => deps.startNews(db)))) result.newsStarted = true;
  // 8. Leagues (last: nothing else waits for them).
  const filled = await step('leagues', result.errors, () => fillPointsBefore(db));
  if (filled) {
    result.leagueMembers = filled;
    await invalidate('rank:league:');
  }
  return result;
}

/** All steps of one tick, without the advisory lock (tests call this directly). */
export async function tickSteps(db: Db, api: EuroleagueApi, now: Date = new Date(), deps: TickDeps = defaultDeps): Promise<TickResult> {
  return tickAfterClaims(db, api, await tickClaims(db, now), now, deps);
}

/**
 * One tick: the claims in a short transaction under the advisory lock (one connection, released within
 * milliseconds), then the slow steps with no transaction open. A tick that finds the lock taken answers
 * { skipped: 'busy' }.
 */
export async function runTick(
  db: Db,
  api: EuroleagueApi,
  now: () => Date = () => new Date(),
  deps: TickDeps = defaultDeps,
): Promise<TickResult> {
  const at = now();
  const claims = await db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${TICK_LOCK_KEY}::bigint) AS locked`;
      if (!row?.locked) return null;
      // The season simulation drives the engine itself: the tick leaves it alone until it ends (or goes stale), and
      // while its scratch schema exists (a run stopped halfway leaves shifted times until they are restored).
      if ((await simulationRunning(tx, at)) || (await scratchExists(tx))) return 'simulation' as const;
      return tickClaims(tx, at);
    },
    { maxWait: 10_000, timeout: TICK_CLAIM_TIMEOUT_MS },
  );
  if (!claims) return { skipped: 'busy', errors: [] };
  if (claims === 'simulation') return { skipped: 'simulation', errors: [] };
  return tickAfterClaims(db, api, claims, at, deps);
}

/** A short line for the log when a tick did something; null when it didn't. */
export function describeTick(result: TickResult): string | null {
  const parts: string[] = [];
  if (result.locked !== undefined) parts.push(`locked Turn ${result.locked}`);
  if (result.lineups !== undefined) parts.push(`stored ${result.lineups} lineups`);
  if (result.live && (result.live.games > 0 || result.live.finalStats.length > 0)) {
    parts.push(`live: ${result.live.games} games, ${result.live.lines} lines, final stats ${result.live.finalStats.length}`);
  }
  if (result.checkLiveScores) parts.push('all games final: Check results');
  if (result.reminders) parts.push(`${result.reminders} Round reminders`);
  if (result.injuries) parts.push(`injuries: ${result.injuries.rows} rows, ${result.injuries.changed} changed`);
  if (result.newsStarted) parts.push('started a EuroLeague news run');
  if (result.leagueMembers) parts.push(`leagues: ${result.leagueMembers} members' earlier points`);
  if (result.errors.length > 0) parts.push(`errors: ${result.errors.join('; ')}`);
  return parts.length > 0 ? `Tick: ${parts.join(', ')}` : null;
}
