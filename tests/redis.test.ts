// The shared Redis client (src/lib/redis.ts): reused while open, replaced once it has given up reconnecting.
// node-redis is mocked: no network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeClient {
  isOpen: boolean;
  on: () => FakeClient;
  connect: () => Promise<FakeClient>;
  sendCommand: ReturnType<typeof vi.fn>;
}

const created: FakeClient[] = [];
vi.mock('redis', () => ({
  createClient: () => {
    const client: FakeClient = {
      isOpen: false,
      on: () => client,
      connect: async () => {
        client.isOpen = true;
        return client;
      },
      sendCommand: vi.fn(async () => 'PONG'),
    };
    created.push(client);
    return client;
  },
}));

describe('getRedis', () => {
  beforeEach(() => {
    created.length = 0;
    vi.resetModules();
  });

  it('reuses one client while it is open', async () => {
    const { getRedis, redisCommand } = await import('../src/lib/redis.js');
    const a = await getRedis('redis://example.test');
    expect(await redisCommand('redis://example.test', ['PING'])).toBe('PONG');
    expect(await getRedis('redis://example.test')).toBe(a);
    expect(created).toHaveLength(1);
  });

  it('connects a new client after the old one gave up reconnecting (closed for good)', async () => {
    const { getRedis } = await import('../src/lib/redis.js');
    const first = await getRedis('redis://example.test');
    (first as unknown as FakeClient).isOpen = false; // what node-redis does when the reconnect strategy gives up
    const second = await getRedis('redis://example.test');
    expect(second).not.toBe(first);
    expect(created).toHaveLength(2);
  });
});

describe('redisCounts', () => {
  const url = 'redis://example.test';
  beforeEach(() => {
    created.length = 0;
    vi.resetModules();
  });

  it('counts the commands sent since then, those without an answer in time and those that failed', async () => {
    const { getRedis, redisCommand, redisCounts, redisSince, REDIS_TIMEOUT_MS } = await import('../src/lib/redis.js');
    await getRedis(url);
    await redisCommand(url, ['PING']);
    const before = redisCounts();
    expect(redisSince(before)).toBeUndefined();

    await redisCommand(url, ['PING']);
    created[0]!.sendCommand.mockRejectedValueOnce(new Error('Socket closed'));
    await expect(redisCommand(url, ['PING'])).rejects.toThrow('Socket closed');
    vi.useFakeTimers();
    try {
      created[0]!.sendCommand.mockReturnValueOnce(new Promise(() => {}));
      const stalled = expect(redisCommand(url, ['PING'])).rejects.toThrow('Redis command timed out');
      await vi.advanceTimersByTimeAsync(REDIS_TIMEOUT_MS);
      await stalled;
    } finally {
      vi.useRealTimers();
    }
    expect(redisSince(before)).toEqual({ commands: 3, timedOut: 1, failed: 1 });
  });
});
