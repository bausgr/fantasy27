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
