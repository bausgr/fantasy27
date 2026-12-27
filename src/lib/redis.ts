import { createClient } from 'redis';

/** Redis URL. The Upstash Vercel integration sets REDIS_URL (older ones KV_URL). */
export function redisUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.REDIS_URL || env.KV_URL || undefined;
}

export const REDIS_TIMEOUT_MS = 2000;

class RedisTimeout extends Error {}

/** Rejects if the promise takes longer than `ms`, so a stalled Redis turns into a quick error. */
export function withTimeout<T>(promise: Promise<T>, ms: number = REDIS_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new RedisTimeout('Redis command timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

type RedisClient = ReturnType<typeof createClient>;
let redisClient: Promise<RedisClient> | undefined;
/** The connected client behind `redisClient`, to see whether it is still open. */
let connected: RedisClient | undefined;

/**
 * One shared, lazily connected client per instance (reused across requests on Fluid compute). A client that gave
 * up reconnecting (the strategy below returns an Error after 4 tries) is closed for good and emits no event, so
 * it is dropped here and the next call connects again; otherwise every command would fail until a restart.
 */
export function getRedis(url: string): Promise<RedisClient> {
  if (connected && !connected.isOpen) {
    redisClient = undefined;
    connected = undefined;
  }
  redisClient ??= createClient({
    url,
    // Fail fast during an outage instead of queueing commands until the function times out.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 2000,
      reconnectStrategy: (retries: number) => (retries > 3 ? new Error('Redis unreachable') : Math.min(retries * 100, 500)),
    },
  })
    // Without a listener node-redis crashes the process on connection errors; it reconnects itself.
    .on('error', (err: Error) => console.error('Redis error:', err.message))
    .connect()
    .then((client) => {
      connected = client as RedisClient;
      return client;
    })
    .catch((err: unknown) => {
      redisClient = undefined; // retry on the next request
      throw err;
    }) as Promise<RedisClient>;
  return redisClient;
}

/** Commands sent to Redis by this process: how many got no answer in time, and how many failed otherwise. */
export interface RedisCounts {
  commands: number;
  timedOut: number;
  failed: number;
}

const counts: RedisCounts = { commands: 0, timedOut: 0, failed: 0 };

/** The counts so far, to compare with later (`redisSince`). */
export const redisCounts = (): RedisCounts => ({ ...counts });

/** What was sent since then; undefined when nothing was (e.g. no Redis is set). */
export function redisSince(before: RedisCounts): RedisCounts | undefined {
  const commands = counts.commands - before.commands;
  return commands > 0 ? { commands, timedOut: counts.timedOut - before.timedOut, failed: counts.failed - before.failed } : undefined;
}

/** Sends one raw command with the shared client and the timeout. */
export async function redisCommand<T>(url: string, args: string[]): Promise<T> {
  counts.commands += 1;
  try {
    return await withTimeout(getRedis(url).then((client) => client.sendCommand(args) as Promise<T>));
  } catch (error) {
    counts[error instanceof RedisTimeout ? 'timedOut' : 'failed'] += 1;
    throw error;
  }
}
