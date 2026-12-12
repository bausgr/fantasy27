// The in-process ticker: runs a tick every 15 s on a long-running server (npm run dev / npm start). Off on Vercel
// (functions don't run in the background: Vercel Cron calls GET /api/cron/tick instead), in tests, and with
// ENGINE_TICKER=off (e.g. a second local server that should leave the engine alone).
import { prisma } from '../db.js';
import { createEuroleagueApi, EUROLEAGUE_BASE_URL, type EuroleagueApi } from '../euroleague/client.js';
import { createHttpClient } from '../euroleague/http.js';
import { loadConfig } from '../config.js';
import { describeTick, runTick } from './tick.js';

export const TICK_INTERVAL_MS = 15_000;

let api: EuroleagueApi | undefined;

/** The EuroLeague client the engine uses (one per process, with the sync's request delay). */
export function engineApi(): EuroleagueApi {
  api ??= createEuroleagueApi(createHttpClient({ baseUrl: EUROLEAGUE_BASE_URL, delayMs: loadConfig(process.env, []).requestDelayMs }));
  return api;
}

export function tickerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENGINE_TICKER !== 'off' && !env.VERCEL && !env.VITEST && env.NODE_ENV !== 'test';
}

/** One tick from the ticker or the cron route, logged only when it did something. */
export async function tickOnce(): Promise<void> {
  const result = await runTick(prisma, engineApi());
  const line = describeTick(result);
  if (line) console.log(line);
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
