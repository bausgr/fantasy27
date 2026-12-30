// The in-process ticker: runs a tick every 15 s on a long-running server (npm run dev / npm start). Off on Vercel
// (functions don't run in the background: Vercel Cron calls GET /api/cron/tick instead), in tests, and with
// ENGINE_TICKER=off (e.g. a second local server that should leave the engine alone).
import { prisma } from '../db.js';
import { createEuroleagueApi, EUROLEAGUE_BASE_URL, EUROLEAGUE_LIVE_URL, type EuroleagueApi } from '../euroleague/client.js';
import { createHttpClient } from '../euroleague/http.js';
import { loadConfig } from '../config.js';
import { cleanupIfDue, describeCleanup } from './cleanup.js';
import { tryRefreshPopularity } from '../game/popularity.js';
import { describeTick, runTick, type TickResult } from './tick.js';

export const TICK_INTERVAL_MS = 15_000;

let api: EuroleagueApi | undefined;

/** The EuroLeague client the engine uses (one per process, with the sync's request delay), with the live site for the live poll. */
export function engineApi(): EuroleagueApi {
  if (!api) {
    const delayMs = loadConfig(process.env, []).requestDelayMs;
    // The live site is asked again a minute later anyway: one quick retry, no long waits.
    api = createEuroleagueApi(
      createHttpClient({ baseUrl: EUROLEAGUE_BASE_URL, delayMs }),
      createHttpClient({ baseUrl: EUROLEAGUE_LIVE_URL, delayMs, maxRetries: 1, timeoutMs: 10_000 }),
    );
  }
  return api;
}

export function tickerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENGINE_TICKER !== 'off' && !env.VERCEL && !env.VITEST && env.NODE_ENV !== 'test';
}

/** One tick from the ticker, logged only when it did something; then the hourly tasks that are due. */
export async function tickOnce(): Promise<void> {
  const result = await runTick(prisma, engineApi());
  const line = describeTick(result);
  if (line) console.log(line);
  await hourlyAfterTick(result);
}

/** What a tick does besides the Turn engine: the clean-up, and the players' popularity (at once after a lock). */
export async function hourlyAfterTick(result: TickResult): Promise<void> {
  await cleanupAfterTick();
  await tryRefreshPopularity(prisma, { force: result.lineups !== undefined });
}

/** The hourly clean-up (cleanup.ts) after a tick; a failure is logged and never fails the tick. */
export async function cleanupAfterTick(): Promise<void> {
  try {
    const done = await cleanupIfDue(prisma);
    const line = done && describeCleanup(done);
    if (line) console.log(line);
  } catch (error) {
    console.error('Clean-up failed:', error instanceof Error ? error.message.split('\n')[0] : error);
  }
}

/**
 * Starts the ticker: one tick at once (catch-up after a restart), then every `intervalMs`. A tick still running
 * when the next is due is not overlapped. Returns a stop function.
 */
export function startTicker(intervalMs: number = TICK_INTERVAL_MS, run: () => Promise<void> = tickOnce): () => void {
  let running = false;
  const fire = async () => {
    if (running) return;
    running = true;
    try {
      await run();
    } catch (error) {
      console.error('Tick failed:', error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void fire(), 0);
  const timer = setInterval(() => void fire(), intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
